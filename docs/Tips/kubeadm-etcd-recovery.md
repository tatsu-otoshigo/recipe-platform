# ローカルkubeadmクラスタのバックアップと復元

Control Planeの `cp-1` にある単一メンバーのetcdを対象にする。etcdのスナップショットから、Namespace、Service、ReplicaSet、SecretなどのKubernetesリソースを取得時点へ戻せる。VM、コンテナイメージ、PV内のファイル、PostgreSQLのデータは、それぞれの保存先をバックアップする。VM全体の復旧は [libvirtのバックアップ・復元手順](libvirt.md#停止中のcp-1とworker-1をバックアップする) を参照する。

現行環境でetcdの接続先、データディレクトリ、ツールのバージョンと復元オプションを確認済み。スナップショット取得と復元の一連の実行は未検証。復元はAPIを停止し、スナップショット取得後のKubernetesリソースの変更が失われるため、事前承認を得たうえで、まず既存VMと同時稼働しない隔離環境で検証する。

バックアップは手順1、復元は手順2から始める。どちらの手順からも以下の共通準備を参照する。

## cp-1でetcdに接続するための準備

`cp-1` にSSH接続し、etcdのデータやTLSの秘密鍵にアクセスできるようにrootのシェルに切り替える。`cp-1` での一連の操作は、設定した変数を使い回すため同じroot Bashで行う。コマンドが失敗した場合は原因を確認してから先へ進む。停止確認に使う `pgrep` は、対象が見つからないときに出力なしで終了コード `1` を返す。

```bash
sudo -i
```

`/etc/kubernetes/manifests/etcd.yaml` でメンバー名が `cp-1`、データディレクトリが `/var/lib/etcd`、ピアURLが `https://192.168.122.10:2380` であることを確認する。APIサーバーのマニフェストでetcdの接続先が `https://127.0.0.1:2379` であることを確認し、`etcdctl` に渡す接続先と証明書ディレクトリを設定する。

```bash
pki=/etc/kubernetes/pki
etcd_connection=(--endpoints=https://127.0.0.1:2379)
```

`etcdctl` が接続先の証明書を検証するためのCA証明書を指定する。Bashの `+=` は、設定済みのオプションのリストに項目を追加する。

```bash
etcd_connection+=(--cacert="$pki/etcd/ca.crt")
```

etcdにクライアントとして認証してもらうため、APIサーバーが使うクライアント証明書と秘密鍵のパスを追加する。

```bash
etcd_connection+=(--cert="$pki/apiserver-etcd-client.crt"
  --key="$pki/apiserver-etcd-client.key")
```

## 1. etcdのスナップショットを取得する

### 1.1 保存先とetcdのツールを準備する

ホストで接続先のコンテキストを確認する。APIに接続できる場合は、登録されているノードが `cp-1` と `worker-1` であることも確認する。

```bash
kubectl config current-context
kubectl get nodes
```

続けて [etcdに接続するための準備](#cp-1でetcdに接続するための準備) を行い、以下は `cp-1` のroot Bashで実行する。

スナップショットや設定には秘密情報が含まれる。これから作るファイルへのアクセスを所有者に制限し、root専用の保存先を作る。

```bash
umask 077
install -d -m 0700 /root/k8s-backups
```

日付とランダムな文字列を含むディレクトリを今回のバックアップ用に作成し、作成したパスを表示する。

```bash
backup=$(mktemp -d "/root/k8s-backups/etcd-$(date +%F)-XXXXXX") &&
  printf 'Backup: %s\n' "$backup"
```

稼働中のetcdを探す。1行だけ表示され、起動引数が `cp-1` のetcdと一致することを確認する。行頭の数字がプロセスID（PID）。

```bash
pgrep -ax etcd
```

確認したetcdのPIDを取得し、`/proc` 経由でそのコンテナ内のツールがあるディレクトリを指す。稼働中のコンテナからコピーすることで、etcdと同じ版のツールを使える。

```bash
etcd_pid=$(pgrep -x etcd)
etcd_bin="/proc/$etcd_pid/root/usr/local/bin"
```

稼働中のetcdに接続する `etcdctl` と、保存したスナップショットの確認・復元に使う `etcdutl` をバックアップ先へコピーする。

```bash
install -m 0700 "$etcd_bin/etcdctl" "$backup/etcdctl"
install -m 0700 "$etcd_bin/etcdutl" "$backup/etcdutl"
```

コピーした両ツールのバージョンを表示し、etcdのマニフェストにあるイメージタグと照合する。

```bash
"$backup/etcdctl" version
"$backup/etcdutl" version
```

### 1.2 スナップショットと設定を保存する

`"${etcd_connection[@]}"` で、準備した接続オプションを1項目ずつ `etcdctl` に渡す。ローカルetcdが `is healthy` と応答することを確認する。

```bash
"$backup/etcdctl" "${etcd_connection[@]}" endpoint health
```

etcdとAPIを稼働させたまま、現在のetcdデータを `snapshot.db` に保存する。

```bash
"$backup/etcdctl" "${etcd_connection[@]}" snapshot save "$backup/snapshot.db"
```

保存したファイルを読み取り、データの更新番号（revision）、キー数、サイズを表で確認する。

```bash
"$backup/etcdutl" snapshot status "$backup/snapshot.db" -w table
```

マニフェスト、証明書、kubeconfigなどが入った `/etc/kubernetes` を、復元時に参照できるよう `kubernetes.tgz` にまとめる。

```bash
tar -C /etc -czf "$backup/kubernetes.tgz" kubernetes
```

### 1.3 バックアップを照合してVM外に保管する

バックアップディレクトリ内で4ファイルのSHA-256を計算し、コピーや復元の前に照合できるよう `SHA256SUMS` に保存する。丸括弧の中だけで作業ディレクトリを移動するため、実行後も元の場所にいる。

```bash
(cd "$backup" && sha256sum snapshot.db kubernetes.tgz etcdctl etcdutl > SHA256SUMS)
```

保存した一覧と実ファイルを照合し、4ファイルすべてに `OK` が表示されることを確認する。

```bash
(cd "$backup" && sha256sum -c SHA256SUMS)
```

5ファイルをアクセス制限と暗号化のあるVM外の保存先にコピーする。コピー先で5ファイルをそろえたディレクトリに移動し、SHA-256を再照合する。スナップショットや設定アーカイブにはSecret、証明書の秘密鍵、kubeconfigが含まれるため、Gitに含めない。

```bash
sha256sum -c SHA256SUMS
```

## 2. etcdを復元する

同じノード名・IP・etcdのメジャーおよびマイナーバージョン、対応する証明書を持つ `cp-1` で行う。VMも失った場合は、先にVMのバックアップから `cp-1` と `worker-1` の復元環境を用意する。設定アーカイブが必要な場合は保護された別ディレクトリに展開し、マニフェスト・証明書を復元先の構成と照合してから使う。

### 2.1 復元に使うバックアップを確認する

現行etcdが正常に応答する場合は、手順1で復元直前のスナップショットも取得し、復元対象と区別して保管する。復元先の `cp-1` で [etcdに接続するための準備](#cp-1でetcdに接続するための準備) を行う。復元に使うディレクトリの実際のパスを `backup` に設定し、4ファイルの照合がすべて `OK` になることを確認する。

```bash
backup=/root/k8s-backups/etcd-YYYY-MM-DD-XXXXXX
(cd "$backup" && sha256sum -c SHA256SUMS)
```

復元対象のスナップショットを読み取り、戻したい時点のrevisionであることを確認する。

```bash
"$backup/etcdutl" snapshot status "$backup/snapshot.db" -w table
```

### 2.2 APIサーバーとetcdを停止する

kubeletが監視するディレクトリのパスを `manifests` に入れ、監視対象外にマニフェストの退避先を作る。

```bash
manifests=/etc/kubernetes/manifests
hold=$(mktemp -d /etc/kubernetes/restore-manifests.XXXXXX)
```

再起動や切り戻しに備え、作成した退避先のパスを表示して控える。

```bash
printf 'Saved manifests: %s\n' "$hold"
```

APIサーバー、コントローラーマネージャー、スケジューラーのマニフェストを退避する。波括弧内の3つの名前がそれぞれ `.yaml` ファイルに展開される。マニフェストが監視ディレクトリからなくなると、kubeletが対応するPodを停止する。

```bash
mv -- "$manifests"/{kube-apiserver,kube-controller-manager,kube-scheduler}.yaml \
  "$hold/"
```

APIサーバーのプロセスが停止したか確認する。出力がある場合は時間を置いて再実行し、何も表示されなくなってから次へ進む。

```bash
pgrep -ax kube-apiserver
```

etcdのマニフェストも退避し、kubeletにetcdのPodを停止させる。

```bash
mv -- "$manifests/etcd.yaml" "$hold/"
```

etcdのプロセスと、etcdのクライアント・ピア用ポート（2379、2380）、APIサーバーのポート（6443）の待ち受けを確認する。etcdプロセスの出力がなく、3ポートすべてに `LISTEN` 行がなくなるまで待つ。

```bash
pgrep -ax etcd
ss -ltn '( sport = :2379 or sport = :2380 or sport = :6443 )'
```

### 2.3 スナップショットを展開して切り替える

復元データの展開と元データの退避に使う作業ディレクトリを `/var/lib` に作成し、パスを表示して控える。

```bash
restore=$(mktemp -d /var/lib/etcd-restore.XXXXXX) &&
  printf 'Restore work directory: %s\n' "$restore"
```

復元オプションに、新しいデータの展開先とetcdのメンバー名を設定する。この時点では変数に保存するだけで、データの展開は後で行う。

```bash
restore_options=(--data-dir "$restore/data" --name cp-1)
```

etcdメンバー間で使うピアURLを設定する。単一メンバー構成のため、クラスターのメンバー一覧にはそのURLと `cp-1` の組み合わせを1件指定する。

```bash
peer_url=https://192.168.122.10:2380
restore_options+=(--initial-cluster "cp-1=$peer_url")
```

このメンバーが知らせる自身のピアURLを追加する。

```bash
restore_options+=(--initial-advertise-peer-urls "$peer_url")
```

元のetcdクラスタと区別するため、ランダムな識別子を使ったクラスター初期化用トークンを指定する。

```bash
cluster_token="recipe-restore-$(cat /proc/sys/kernel/random/uuid)"
restore_options+=(--initial-cluster-token "$cluster_token")
```

スナップショットのrevisionを10億進め、そのrevisionまでを圧縮済みとして記録する。Kubernetesのクライアントが古いrevisionからの監視を続けようとしたときに、最新の状態を取り直せるようにする。 [etcdの復元とrevision bump](https://etcd.io/docs/v3.7/op-guide/recovery/)

```bash
restore_options+=(--bump-revision 1000000000 --mark-compacted)
```

組み立てたオプションを `etcdutl` に渡し、スナップショットを `$restore/data` に展開する。復元コマンドが成功したことを確認してから切り替えに進む。

```bash
"$backup/etcdutl" snapshot restore "$backup/snapshot.db" "${restore_options[@]}"
```

`test -s` で復元したDBファイルが空でないことを確認する。`&&` でつないだ後続の操作は、直前の操作が成功したときだけ実行する。元データを `$restore/before` に退避し、復元データを `/var/lib/etcd` に移す。途中で失敗した場合は手順2.5で切り戻す。別の環境で `/var/lib/etcd` がマウントポイントの場合は、切り替え方法をその構成に合わせる。

```bash
test -s "$restore/data/member/snap/db" && mv -- /var/lib/etcd "$restore/before" &&
  mv -- "$restore/data" /var/lib/etcd
```

### 2.4 コントロールプレーンとWebの復旧を確認する

etcdのマニフェストをkubeletの監視ディレクトリに戻し、復元したデータでetcdを起動する。

```bash
mv -- "$hold/etcd.yaml" "$manifests/"
```

`etcdctl` で起動後の応答を確認する。起動中に接続できない場合は少し待って再実行し、`is healthy` と表示されてからAPIサーバーを起動する。

```bash
"$backup/etcdctl" "${etcd_connection[@]}" endpoint health
```

APIサーバー、コントローラーマネージャー、スケジューラーのマニフェストを戻し、kubeletに各Podを起動させる。

```bash
mv -- "$hold"/{kube-apiserver,kube-controller-manager,kube-scheduler}.yaml \
  "$manifests/"
```

`cp-1` のkubeletを再起動し、復元前の状態を参照し続けないようにする。管理用kubeconfigを使ってAPIの `/readyz` が `ok` を返すことを確認する。 [Kubernetesのetcd復元手順](https://kubernetes.io/docs/tasks/administer-cluster/configure-upgrade-etcd/#restoring-an-etcd-cluster)

```bash
systemctl restart kubelet
kubectl --kubeconfig=/etc/kubernetes/admin.conf get --raw='/readyz'
```

APIが利用可能になったら、`worker-1` にSSH接続し、ワーカーノードのkubeletも再起動する。

```bash
sudo systemctl restart kubelet
```

ホストで両ノードが `Ready` で、`kube-system` のコントロールプレーンPodが稼働していることを確認する。

```bash
kubectl get nodes
kubectl -n kube-system get pods -o wide
```

ホストで `recipe-app` のReplicaSet、Pod、Service、EndpointSliceを表示し、バックアップ時点のリソースが確認できることを確かめる。バックアップ時点でWebを配備済みなら、EndpointSliceでServiceの接続先を確認し、[ホストからポート転送](deploy_conatiner.md#5-vm再起動後の確認)してトップページがHTTP `200` を返すことを確認する。

```bash
kubectl -n recipe-app get rs,pod,svc,endpointslice -o wide
```

### 2.5 復元に失敗した場合は元のetcdへ切り戻す

起動済みのコンポーネントがあれば、戻したマニフェストを手順2.2の順に再退避し、APIサーバーとetcdの停止を確認する。

- 入れ替えが完了していた場合は、復元側の `/var/lib/etcd` を `$restore/failed` へ移し、`$restore/before` を `/var/lib/etcd` に戻す。
- 入れ替え途中で失敗し、`/var/lib/etcd` が空いている場合は、`$restore/before` を `/var/lib/etcd` に戻す。

手順2.4と同じ順でマニフェストを戻し、APIとノードの状態を確認する。
