# 今後の課題一覧

更新日：2026-12-07

進捗管理の正本はGoogle SheetsのWBS。ここには、WBSへ起こす前の課題・判断の保留事項・改善候補を記録する。着手する際はWBSへタスク化し、重要な設計判断はADRに残す。

## 優先度の目安

- 高：アプリの完成に必要
- 中：運用・再現性・セキュリティの向上
- 低：学習・最適化・将来対応

## 課題一覧

| ID | 課題 | 優先度 | 現状 | 次の判断・作業 | 関連 |
|---|---|---|---|---|---|
| B-001 | ローカルk8s環境のコンテナイメージの置き場を用意する | 中 | 当面はノードのローカルへ取り込む（下記）。置き場は未整備 | 下記「B-001 候補案」から選定し、ADRに記録する | [構築手順 6〜7](Tips/kubeadm-k8s-deploy.md#67-イメージの準備とデプロイ) |
| B-002 | ホストからのkubectl操作設定 | 中 | cp-1の `~/.kube/config` をホストへコピーする方針（ユーザー決定）。設計書の「kubeconfigをホストへ回収しない」記述と矛盾する | 完了後に設計書を更新し、ADRに判断を記録する。将来は権限を絞った専用ユーザーへ置き換える | [構築手順](Tips/kubeadm-k8s-deploy.md) |
| B-003 | 管理者権限のkubeconfigを権限の絞られた認証情報へ置き換える | 低 | B-002は cluster-admin 権限を使う | 専用ユーザー（証明書）とRBACを設計する | B-002 |
| B-004 | 別VMでの再構築検証（Ansible） | 中 | 実装と事前検証までで完了。再構築の実証は未実施 | 必要時にVMを作り直し、`site.yml` で構築できるか確認する | [infra/ansible](../infra/ansible/README.md) |
| B-005 | 検証用リソースの片付け確認 | 低 | `net-check` Namespaceは存在しないことを確認済み（2026-12-07） | 手順書とSTATUS.mdへ反映する | [構築手順](Tips/kubeadm-k8s-deploy.md) |
| B-006 | Podに `readinessProbe` / `livenessProbe` を設定する | 中 | 難易度が高いため後回し（ユーザー判断）。`kubernetes/base/pod.yaml` には未設定 | Podの単体動作を確認後に、`httpGet`（`/`、port 3000）で設定する。readinessは受付可否、livenessは再起動判断の用途。Deployment化の前までに対応する | [構築手順 6〜7](Tips/kubeadm-k8s-deploy.md#67-イメージの準備とデプロイ) |
| B-007 | LoadBalancerによるホストからの接続 | 中 | `port-forward` でホストからトップページを表示できた（ユーザー報告）。常設の接続方法は後回し | ローカルクラスタでLoadBalancerを利用する方法を検討し、ホストからトップページにアクセスできることを確認する | [構築手順](Tips/kubeadm-k8s-deploy.md) |
| B-008 | 認証・認可の導入 | 高 | 最初の実装では後回し。既存要件では夫婦のGoogleアカウントに限定した利用が初回リリースに必要 | Googleログイン・ログアウトと利用者の許可方法を設計・実装し、許可されていない利用者からのデータアクセスを防げることを確認する | [要件 R-007・R-008](overview/requirements.md) |
| B-009 | 食材情報と食材名検索 | 高 | 最初の実装は登録日・料理名・URLと料理名検索に絞る。食材名・数量は後回し | 食材情報の登録方法と食材名検索を設計し、必要に応じて数量の扱いも検討する | [要件 R-001・R-002](overview/requirements.md) |
| B-010 | 独立したAPIの必要性を検討する | 低 | 最初はホストPCからの利用を対象とし、Next.jsのサーバー側処理でDBへ接続する方針。独立したAPIの構築は後回し | 別クライアントからの利用やバックエンド分離が必要になった時点で、APIの要否と構成を検討する | [アプリケーション設計](overview/application-design.md) |

## B-001 コンテナイメージの置き場

### 現在の方針

ユーザー判断により、当面は `docker save` → 各ノードへ転送 → `ctr -n k8s.io images import` でノードのローカルへ取り込む。

- 取り込み先は、アプリのPodが配置されるノード。`cp-1` には `node-role.kubernetes.io/control-plane:NoSchedule` のtaintがあり、通常のPodは配置されない。`worker-1` にtaintはない。このためアプリのイメージは `worker-1` だけで足りる。`cp-1` にも配置する場合は、tolerationの追加など別の設定が必要になる。
- 将来、ワーカーを増やす場合やレプリカを複数ノードへ分散する場合は、全ワーカーへ取り込む必要がある。
- マニフェストでは `imagePullPolicy: IfNotPresent` を明示し、タグは `latest` を避けてバージョンを指定する。

制約：

- イメージの更新のたびに手作業の転送・取り込みが必要。
- 取り込み忘れたノードにPodが配置されると `ErrImagePull` になる。
- `push → pull` の流れを検証できない。

### 候補案

| 案 | 概要 | 長所 | 短所・課題 | 資源の目安 |
|---|---|---|---|---|
| A. ノードのローカル（現行） | `ctr import` で各ノードへ取り込む | 追加の仕組みが不要 | 手作業。配布の再現性が低い | なし |
| B. ホストにレジストリ（Distribution / Zot） | ホストのDockerでレジストリを起動し、VMから `pull` する | 構成が単純。`push → pull` を学べる | ホストが停止すると取得できない。ノードのcontainerdに接続先とhttp/CAの設定が必要 | 数十〜百MB |
| C. ホストにHarbor（Docker Compose） | ホストにHarborを導入する | UI、RBAC、脆弱性スキャン、署名、監査ログ。Artifact Registryの機能に近い | 複数コンテナ。メモリ約4GiB以上。TLS・認証の設定が必要 | 2CPU・4GiB以上 |
| D. クラスタ内にレジストリ（Distribution / Zot）+ PV | PodとPVでレジストリを動かし、NodePortで公開する | PV・StorageClass・NodePortの学習になる | StorageClassが未導入。クラスタ障害時にイメージが取れない循環依存。ノード固定のlocal PVが必要。containerdはService DNSを引けないためNodePortで参照する | 小さい |
| E. クラスタ内にHarbor（Helm） | HelmでHarborを導入する | 運用の学習として最も充実 | VMのメモリ（各4GiB）が不足する。複数のPVが必要。クラスタ依存が強い | VMの増設が前提 |
| F. GCP Artifact Registry | ローカルクラスタからGCPのレジストリへ `push` / `pull` する | 本番と同じ参照先。CI/CDと接続しやすい | 課金・認証（imagePullSecret、サービスアカウント鍵またはWorkload Identity）。鍵の管理。VMのインターネット接続が必要 | GCP側 |

### 選定の目安

- アプリの完成を優先する間は A を使う。
- `push → pull` の流れを学ぶ段階で B を試す。軽量で、AnsibleによるノードのcontainerdへのCA・接続先設定も練習できる。
- 運用機能の学習が目的なら C。VMを増設せずに済む。
- 本番はArtifact Registryを使う想定のため、`overlays/prod` で `image:` を差し替える。CI/CD整備の段階でFを導入する。
- 保存先がクラスタ内のD・Eは、クラスタを再構築するとデータが消える。循環依存を理解したうえで選ぶ。

### 切り替え時の共通作業

- 各ノードのcontainerdの `hosts.toml` へ接続先とTLS（自己署名CAまたはhttp許可）を設定し、Ansibleで管理する。
- マニフェストの `image:` のレジストリ名を変更する。
- 認証が必要な場合は `imagePullSecret` を作成する。秘密情報はGitに含めない。
- 選定結果をADRに記録し、構築手順書を更新する。
