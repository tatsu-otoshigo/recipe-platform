# コンテナイメージの移送とアプリのデプロイ

ローカルのDockerイメージをworkerノードのcontainerdへ移し、単体PodとServiceでWebアプリを起動する手順。2026-12-07の操作履歴と確認済みの状態をもとに整理した。

## 前提

- ホストから対象クラスタへ `kubectl` で接続できること。操作前に `kubectl config current-context` と `kubectl get nodes` で接続先とノードを確認する。
- ホストにビルド済みの `recipe-web:v1.2.0` があること。`docker images` で確認する。
- この環境の配置先は `worker-1`（`192.168.122.11`）。別のworkerに配置する場合は、そのノードにもイメージが必要。
- マニフェストはリポジトリの `kubernetes/base/` にある。Podの `imagePullPolicy: IfNotPresent` はローカルにイメージがあればそれを使い、なければ取得を試みる。

## 1. イメージを保存・転送する

ホストで実行する。Dockerイメージをアーカイブにして、workerへ転送する。

```bash
docker save recipe-web:v1.2.0 -o ~/recipe-web_v1.2.0.tar
ls -lh ~/recipe-web_v1.2.0.tar
scp ~/recipe-web_v1.2.0.tar tkmt@192.168.122.11:~/
ssh tkmt@192.168.122.11
```

`ls` でアーカイブの存在を確認し、転送後はworkerに接続する。

## 2. workerのcontainerdへ取り込む

workerで実行する。Kubernetesが使う `k8s.io` 名前空間に取り込み、イメージ名とタグを確認する。

```bash
sudo ctr -n k8s.io images import ~/recipe-web_v1.2.0.tar
sudo ctr -n k8s.io images ls | grep recipe-web
```

`recipe-web:v1.2.0` に対応するイメージが表示されることを確認する。取り込み後、不要なアーカイブをworkerで削除し、ホストへ戻る。

```bash
rm ~/recipe-web_v1.2.0.tar
exit
```

ホスト側のアーカイブも不要であれば削除する。

```bash
rm ~/recipe-web_v1.2.0.tar
```

## 3. PodとServiceを適用する

ホストのリポジトリルートで実行する。初回はNamespaceを先に作成し、その後にPodとServiceを検証・適用する。

```bash
kubectl apply -f kubernetes/base/namespace.yaml
kubectl get namespace recipe-app
kubectl apply --dry-run=server -f kubernetes/base/pod.yaml -f kubernetes/base/service.yaml
kubectl apply -f kubernetes/base/pod.yaml -f kubernetes/base/service.yaml
```

初回のNamespace作成後、サーバー側の事前検証が成功することを確認する。上記は単体Podで検証したときの手順。現在の `kustomization.yaml` はNamespace・ReplicaSet・Serviceを参照する。既存のNamespaceとServiceにReplicaSetを配備する場合は、`kubectl apply -f kubernetes/base/replicaset.yaml` を実行し、`kubectl -n recipe-app get rs,pod -o wide` でReadyが1になることを確認する。

## 4. 起動と通信を確認する

ホストからPodとService、起動ログを確認する。

```bash
kubectl -n recipe-app get pod,svc -o wide
kubectl -n recipe-app logs recipe-web
kubectl -n recipe-app get endpointslice -l kubernetes.io/service-name=recipe-web
```

Podが `1/1 Running` で、ログにNext.jsの起動が表示され、EndpointSliceにPodのIPとポート3000が登録されていることを確認する。

Serviceは `ClusterIP` のため、クラスタ内から確認する。今回の環境ではworker上から次を実行し、HTTP 200を確認した。Service IPは環境により変わるため、上記の `get` の結果に置き換える。

```bash
curl -i http://<ServiceのClusterIP>/
```

この手順では単体Podを使用する。Pod自体が削除された場合は自動で再作成されない。常設の公開方法は後続課題とする。

## 5. VM再起動後の確認

2026-12-07に両VMをゲスト内から再起動し、再起動前後のboot IDの変化を確認した。ホストから各VMへ接続して実行する。対象ホストを確認してから実施する。

```bash
cat /proc/sys/kernel/random/boot_id
sudo systemctl reboot
```

再接続後にboot IDが変わったことを確認する。Control Planeを先に再起動し、Kubernetes APIの復帰後にworkerを再起動した。ホストで両ノードとPodの状態を確認する。

```bash
kubectl get nodes
kubectl -n recipe-app get pod,svc,endpointslice -o wide
kubectl -n recipe-app logs recipe-web
```

両ノードが `Ready`、Podが `1/1 Running` に復帰し、EndpointSliceがPodを参照することを確認した。ホストで次を実行し、ブラウザで `http://localhost:8080` を開く。

```bash
kubectl -n recipe-app port-forward svc/recipe-web 8080:80
```

トップページが表示されることを確認した。HTTP 200とページの見出しも確認済み。`port-forward` は確認後に `Ctrl+C` で終了でき、再接続時は再実行する。LoadBalancerによる接続は後続課題。
