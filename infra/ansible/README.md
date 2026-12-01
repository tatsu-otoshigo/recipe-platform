# ローカルKubernetesノードの構成管理

CP-1・Worker-1のOS・ミドルウェア構成をAnsibleで管理する。対象はUbuntu 24.04の2台。

現在はOS設定（swap・カーネルモジュール・sysctl）を実装済み。今後、containerdとKubernetesツール（kubeadm・kubelet・kubectl）の導入手順を追加する。VMの起動・再起動は別途実施する。

## ファイル構成

```text
infra/ansible/
├── inventories/local/hosts.yml       # 対象VMのIP・SSHユーザー・鍵のパス
├── playbooks/
│   ├── os-setup.yml                  # OS設定・適用の順序
│   └── files/
│       ├── k8s.conf                 # 起動時に読み込むモジュール
│       └── 99-kubernetes.conf       # 起動時の通信設定
└── README.md
```

今は1つのPlaybookで追える規模のため、rolesへの分割や追加コレクションは使わない。接続先の変更はinventory、モジュール・通信設定の変更は `files/`、処理の変更はPlaybookを編集する。

## OS設定

対象のPlaybookは `playbooks/os-setup.yml`。

### 管理する設定

| 対象 | 設定内容 |
|---|---|
| 現在のswap | 使用中の場合だけ `swapoff -a` で無効化 |
| `/etc/fstab` | 有効なswap登録だけをコメントアウト。変更時に元ファイルをバックアップ |
| `/etc/modules-load.d/k8s.conf` | `overlay`・`br_netfilter` を起動時に読み込む |
| 現在のモジュール | 未読み込みのモジュールだけを `modprobe` で読み込む |
| `/etc/sysctl.d/99-kubernetes.conf` | ブリッジのIPv4・IPv6フィルタリングとIPv4転送を有効化 |
| 現在の通信設定 | ファイル変更または実際の値との差がある場合に設定を適用 |

2つの設定ファイルはAnsibleが全体を管理する。変更時には対象VM側へバックアップを保存する。今回のVMではswap登録はもともとなく、fstabは変更されない。fstab以外でswapを生成する仕組み（zramや独自のswap unitなど）は管理対象外。

### 実行前提

- ホストにAnsibleが導入されていること。標準モジュールだけを利用し、追加コレクションは不要。構文・チェックモード検証にはansible-core 2.16.3を使用。
- 両VMが起動済みで、inventoryのユーザー・鍵でSSH接続できること。SSHのホスト鍵確認は有効のまま利用する。
- VM側でPython 3とパスワードなしsudoが利用できること。鍵の秘密値やパスワードはinventoryに書かない。

### 確認と適用

以下はリポジトリルートからホスト上で実行する。

```bash
# 接続先と実行対象を確認する（VMへの設定変更なし）
ansible-inventory -i infra/ansible/inventories/local/hosts.yml --graph
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --list-hosts

# 構文を確認する
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --syntax-check

# 両VMの現在値と設定ファイルを確認し、変更予定を表示する
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --check --diff
```

チェックモードでは設定の書き込み・swap無効化・モジュール読み込み・sysctl適用を行わない。状態取得のコマンドは実行する。未設定のVMでは、モジュールを実際に読み込まないためsysctl取得が失敗することがある。また、swap無効化とsysctl適用のタスクはスキップされるため、`changed=0` だけで完了とは判断しない。

変更予定を確認した後、次で適用する。1台ずつ進める場合は末尾に `--limit cp-1` または `--limit worker-1` を付ける。

```bash
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --diff
```

同じコマンドをもう一度実行し、両VMとも `changed=0`・`failed=0` になることを確認する。再起動は自動実行しない。再起動後の確認方法と期待値は [構築手順の3.1](../../docs/Tips/kubeadm-k8s-deploy.md#31-os設定両vmで実行) を参照する。

### 検証結果（2026-12-01）

- ansible-core 2.16.3で構文チェック成功。inventoryの対象が `cp-1`・`worker-1` の2台であることを確認。
- 両VMで `--check --diff` が成功し、それぞれ `ok=8 changed=0 unreachable=0 failed=0 skipped=2`。使用中のswapがなく、fstab・永続設定ファイル・読み込み済みモジュールが定義と一致した。現在のsysctl値も3項目すべて `1`。
- fstabの置換条件はダミー入力で確認し、swap行だけがコメントアウトされ、再実行で追加変更がないことを確認。
- 実適用と再適用による冪等性、未設定VMからの構築は未検証。VMのOS設定変更・再起動は実施していない。
