# ローカルKubernetes用VMの構成

KVM/QEMU上のVMをlibvirtで管理し、cloud-initで初回設定する。
CP-1とWorker-1が基本構成。GPU実習時は [Worker-2の手順](../../docs/Tips/worker-2-gpu.md) に従って3台目を追加する。

## VMとネットワーク

| libvirt VM名 | OSホスト名 | vCPU | メモリ | ディスク | IP | MAC |
|---|---|---:|---:|---:|---|---|
| CP-1 | cp-1 | 2 | 4GiB | 30GiB | 192.168.122.10 | 52:54:00:12:20:10 |
| Worker-1 | worker-1 | 2 | 4GiB | 30GiB | 192.168.122.11 | 52:54:00:12:20:11 |
| Worker-2 | worker-2 | 4 | 14GiB | 100GiB（差分） | DHCP | 52:54:00:ab:42:02 |

[Worker-2.xml](domains/Worker-2.xml) はGPUと音声のPCIアドレスを物理ホストに合わせる。専用の [cloud-init](cloud-init/Worker-2/) を使う。

接続先はNAT方式の `default`（`192.168.122.0/24`）。ゲートウェイは `192.168.122.1`。CP-1とWorker-1はVM内でDHCPを使い、libvirtのMACアドレスに対するDHCP予約で同じIPを払い出す。OSホスト名はKubernetes用に小文字とする。

2026-11-29に `qemu:///system` の既存VM・DHCPリース・予約が空であることを確認した。適用時にも重複や現行設定との差分を確認する。

## ファイル

| ファイル | 役割 | 状態 |
|---|---|---|
| `domains/CP-1.xml`、`domains/Worker-1.xml` | CPU・メモリ・ディスク参照・仮想NIC | 定義済み |
| `networks/default.xml` | 既存NAT設定と2台のDHCP予約 | 2台分の予約を定義 |
| `pools/images.xml` | VMディスク・設定ISOを置くディレクトリプール | 再構築用定義 |
| `cloud-init/user-data.yaml.example` | 共通のユーザー・SSH公開鍵 | ユーザーが編集するテンプレート |
| `cloud-init/CP-1/meta-data.yaml`、`cloud-init/Worker-1/meta-data.yaml` | VMの識別子・OSホスト名 | 定義済み |

ネットワークXMLはこのホストの既存defaultのUUID・ブリッジMACを保持している。他ホストへそのまま移植する場合は、それらの識別情報を見直す。

## 構築手順

SSH鍵の作成、cloud-init設定、ディスク準備、VMへの接続確認は、[kubeadm構築手順の「2 VM作成」](../../docs/Tips/kubeadm-k8s-deploy.md#2-vm作成) にまとめる。

## Git管理

定義・初期設定・手順を管理する。仮想ディスク・ISO・SSH秘密鍵・パスワードは含めない。生成物はGit管理外の保存先へ置く。

個人用の `cloud-init/user-data.yaml` はGit除外対象。共有するひな形は `user-data.yaml.example` で管理し、秘密情報を記載しない。SSH公開鍵は秘密情報ではないが、今回は個人用設定としてローカルに保持する。VM固有の `meta-data.yaml` とVM・ネットワークのXMLはGit管理対象とする。ローカルの追加ファイルは `local/`、生成物は `generated/` に置く場合も除外される。

ホスト情報は [構築手順のホスト情報](../../docs/Tips/kubeadm-k8s-deploy.md#ホストの情報) を参照する。
