# ローカルkubeadmクラスタのバックアップと復元

Control Planeの `cp-1` にある単一メンバーのetcdを対象にする。etcdのスナップショットから、Namespace、Service、ReplicaSet、SecretなどのKubernetesリソースを取得時点へ戻せる。VM、コンテナイメージ、PV内のファイル、PostgreSQLのデータは、それぞれの保存先をバックアップする。VM全体の復旧は [libvirtのバックアップ・復元手順](libvirt.md#停止中のcp-1とworker-1をバックアップする) を参照する。

現行環境でetcdの接続先、データディレクトリ、ツールのバージョンと復元オプションを確認済み。スナップショット取得と復元の一連の実行は未検証。復元はAPIを停止し、スナップショット取得後のKubernetesリソースの変更が失われるため、事前承認を得たうえで、まず既存VMと同時稼働しない隔離環境で検証する。

## 1. etcdのスナップショットを取得する

ホストで `kubectl config current-context` と `kubectl get nodes` を確認してから `cp-1` にSSH接続する。以降は `cp-1` で `sudo -i` した同じBashで実行する。コマンドが失敗した場合は次の工程へ進む前に原因を確認する。

`/etc/kubernetes/manifests/etcd.yaml` のメンバー名が `cp-1`、データディレクトリが `/var/lib/etcd`、ピアURLが `https://192.168.122.10:2380` であることを確認する。APIサーバーのマニフェストでは、etcdの接続先が `https://127.0.0.1:2379` であることを確認する。次のコマンドでは稼働中のetcdコンテナから同じ版のツールを取り出し、etcdやAPIを稼働させたままスナップショットを取得する。

```bash
umask 077
install -d -m 0700 /root/k8s-backups
backup=$(mktemp -d /root/k8s-backups/etcd-$(date +%F)-XXXXXX)
printf 'Backup: %s\n' "$backup"

etcd_pid=$(awk '
  NR == FNR { if ($2 == "registry.k8s.io/etcd:3.7.0-0") ids[$1] = 1; next }
  $1 in ids && $3 == "RUNNING" { print $2 }
' <(ctr -n k8s.io containers ls) <(ctr -n k8s.io tasks ls))
printf 'etcd PID: %s\n' "$etcd_pid"
```

PIDが1つ表示されることを確認する。etcdのイメージを更新した場合は、マニフェストで確認したタグを使う。

```bash
install -m 0700 "/proc/$etcd_pid/root/usr/local/bin/etcdctl" "$backup/etcdctl"
install -m 0700 "/proc/$etcd_pid/root/usr/local/bin/etcdutl" "$backup/etcdutl"
"$backup/etcdctl" version
"$backup/etcdutl" version

etcd_connection=(
  --endpoints=https://127.0.0.1:2379
  --cacert=/etc/kubernetes/pki/etcd/ca.crt
  --cert=/etc/kubernetes/pki/apiserver-etcd-client.crt
  --key=/etc/kubernetes/pki/apiserver-etcd-client.key
)
"$backup/etcdctl" "${etcd_connection[@]}" endpoint health
"$backup/etcdctl" "${etcd_connection[@]}" snapshot save "$backup/snapshot.db"
"$backup/etcdutl" snapshot status "$backup/snapshot.db" -w table
tar -C /etc -czf "$backup/kubernetes.tgz" kubernetes
(
  cd "$backup" &&
    sha256sum snapshot.db kubernetes.tgz etcdctl etcdutl > SHA256SUMS &&
    sha256sum -c SHA256SUMS
)
```

確認ポイントは、エンドポイントが正常で、スナップショットのrevision・キー数・サイズが表示され、全ファイルのSHA-256照合が `OK` になること。ファイル一式をアクセス制限と暗号化のあるVM外の保存先にコピーし、コピー先でも `sha256sum -c SHA256SUMS` を実行する。スナップショットや設定アーカイブにはSecret、証明書の秘密鍵、kubeconfigが含まれるため、Gitに含めない。

## 2. etcdを復元する

同じノード名・IP・etcdのメジャーおよびマイナーバージョン、対応する証明書を持つ `cp-1` で行う。VMも失った場合は、先にVMのバックアップから `cp-1` と `worker-1` の復元環境を用意する。設定アーカイブが必要な場合は保護された別ディレクトリに展開し、マニフェスト・証明書を復元先の構成と照合してから使う。

### 2.1 APIサーバーとetcdを停止する

`cp-1` のroot Bashで `backup` に検証済みバックアップの実際のパスを設定する。チェックサムとスナップショットのrevisionを確認する。現行etcdが正常に応答する場合は、手順1で復元直前のスナップショットも取得し、復元対象と区別して保管する。

```bash
backup=/root/k8s-backups/etcd-YYYY-MM-DD-XXXXXX
(cd "$backup" && sha256sum -c SHA256SUMS)
"$backup/etcdutl" snapshot status "$backup/snapshot.db" -w table

manifests=/etc/kubernetes/manifests
hold=$(mktemp -d /etc/kubernetes/restore-manifests.XXXXXX)
printf 'Saved manifests: %s\n' "$hold"
mv -- "$manifests"/{kube-apiserver,kube-controller-manager,kube-scheduler}.yaml "$hold/"
```

kubeletが変更を検知し、`pgrep -ax kube-apiserver` の出力がなくなってからetcdも停止する。待機中はマニフェストを監視ディレクトリに戻さない。

```bash
mv -- "$manifests/etcd.yaml" "$hold/"
pgrep -ax etcd
ss -ltn '( sport = :2379 or sport = :2380 or sport = :6443 )'
```

etcdプロセスの出力がなく、3ポートすべてにLISTEN行がないことを確認してから次に進む。マニフェストの退避先は `/etc/kubernetes/manifests` の外に置く。

### 2.2 スナップショットを展開して切り替える

`cp-1` で復元データを新規ディレクトリに作る。この構成では `/var/lib/etcd` をディレクトリごと退避できる。別の環境でこのパスがマウントポイントの場合は、切り替え方法をその構成に合わせる。

```bash
restore=$(mktemp -d /var/lib/etcd-restore.XXXXXX)
printf 'Restore work directory: %s\n' "$restore"
"$backup/etcdutl" snapshot restore "$backup/snapshot.db" \
  --data-dir "$restore/data" \
  --name cp-1 \
  --initial-cluster cp-1=https://192.168.122.10:2380 \
  --initial-advertise-peer-urls https://192.168.122.10:2380 \
  --initial-cluster-token "recipe-restore-$(cat /proc/sys/kernel/random/uuid)" \
  --bump-revision 1000000000 --mark-compacted
```

revisionを進め、古いKubernetesクライアントの監視を再同期させる設定。復元が成功し、`$restore/data/member/snap/db` が存在することを確認してから切り替える。元のデータは退避先に保持する。 [etcdの復元とrevision bump](https://etcd.io/docs/v3.7/op-guide/recovery/)

```bash
test -s "$restore/data/member/snap/db" &&
  mv -- /var/lib/etcd "$restore/before" &&
  mv -- "$restore/data" /var/lib/etcd
```

### 2.3 コントロールプレーンとWebの復旧を確認する

```bash
mv -- "$hold/etcd.yaml" "$manifests/"
"$backup/etcdctl" \
  --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt \
  --cert=/etc/kubernetes/pki/apiserver-etcd-client.crt \
  --key=/etc/kubernetes/pki/apiserver-etcd-client.key endpoint health
```

etcdが正常に応答することを確認してから、残りのマニフェストを戻す。kubeletを再起動して、復元前の状態を参照し続けないようにする。

```bash
mv -- "$hold"/{kube-apiserver,kube-controller-manager,kube-scheduler}.yaml "$manifests/"
systemctl restart kubelet
kubectl --kubeconfig=/etc/kubernetes/admin.conf get --raw='/readyz'
```

APIの `/readyz` が `ok` を返したら、`worker-1` にSSH接続し、`sudo systemctl restart kubelet` を実行する。ホストで次を確認する。 [Kubernetesのetcd復元手順](https://kubernetes.io/docs/tasks/administer-cluster/configure-upgrade-etcd/#restoring-an-etcd-cluster)

```bash
kubectl get nodes
kubectl -n kube-system get pods -o wide
kubectl -n recipe-app get rs,pod,svc,endpointslice -o wide
```

確認ポイントは、両ノードが `Ready`、コントロールプレーンのPodが稼働し、バックアップ時点のリソースが確認できること。バックアップ時点でWebを配備済みなら、Serviceの接続先を確認し、[ホストからポート転送](deploy_conatiner.md#5-vm再起動後の確認)してトップページがHTTP `200` を返すことを確認する。

### 2.4 復元に失敗した場合は元のetcdへ切り戻す

戻したマニフェストを手順2.1の順に再退避し、APIサーバーとetcdの停止を確認する。データの入れ替えが完了していた場合は、復元側の `/var/lib/etcd` を `$restore/failed` へ移し、`$restore/before` を `/var/lib/etcd` に戻す。入れ替え途中で失敗し、`/var/lib/etcd` が空いている場合は、元データだけを戻す。手順2.3と同じ順でマニフェストを戻し、APIとノードの状態を確認する。
