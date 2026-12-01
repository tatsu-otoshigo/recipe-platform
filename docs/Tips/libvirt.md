# KVM/QEMU 仮想マシン管理コマンド集

`libvirt` の `virsh` / `virt-install` と `qemu-img` を中心に、VM管理でよく使うコマンドをまとめる。

## 1. 環境確認

```bash
# CPUの仮想化支援確認 (0より大きければOK)
egrep -c '(vmx|svm)' /proc/cpuinfo

# KVMが使えるか確認
kvm-ok                       # cpu-checker パッケージ
lsmod | grep kvm             # kvm_intel / kvm_amd がロードされているか
ls -l /dev/kvm

# libvirtデーモンの状態
systemctl status libvirtd
virsh version
virt-host-validate           # ホスト設定の総合チェック

# 権限 (libvirt / kvm グループ)
sudo usermod -aG libvirt,kvm $USER
```

## 2. VM作成

```bash
# ディスクイメージ作成
qemu-img create -f qcow2 /var/lib/libvirt/images/vm1.qcow2 20G

# ISOからインストール
virt-install \
  --name vm1 \
  --memory 2048 --vcpus 2 \
  --disk path=/var/lib/libvirt/images/vm1.qcow2,format=qcow2 \
  --cdrom /path/to/ubuntu.iso \
  --os-variant ubuntu24.04 \
  --network network=default \
  --graphics vnc

# 利用可能なOS種別の検索
virt-install --osinfo list | grep -i ubuntu   # または osinfo-query os
```

## 3. VMの基本操作 (virsh)

```bash
virsh list --all             # 全VM一覧 (停止中含む)
virsh start vm1              # 起動
virsh shutdown vm1           # ACPI経由で正常停止
virsh destroy vm1            # 強制停止 (電源断相当。VM削除ではない)
virsh reboot vm1             # 再起動
virsh suspend vm1            # 一時停止
virsh resume vm1             # 再開
virsh autostart vm1          # ホスト起動時に自動起動
virsh autostart --disable vm1
virsh console vm1            # シリアルコンソール接続 (抜けるのは Ctrl+])
```

## 4. VM情報・設定

```bash
virsh dominfo vm1            # 概要 (CPU/メモリ/状態)
virsh domstate vm1           # 状態のみ
virsh dumpxml vm1            # XML定義の出力
virsh edit vm1               # XML定義の編集
virsh domifaddr vm1          # IPアドレス確認
virsh domblklist vm1         # 接続ディスク一覧
virsh vcpucount vm1
virsh setmem vm1 4G --config # メモリ変更 (--live で稼働中に反映)
virsh setvcpus vm1 4 --config --maximum
```

## 5. スナップショット

```bash
virsh snapshot-create-as vm1 snap1 "説明文"
virsh snapshot-list vm1
virsh snapshot-info vm1 snap1
virsh snapshot-revert vm1 snap1
virsh snapshot-delete vm1 snap1
```

## 6. ディスク・イメージ操作 (qemu-img)

```bash
qemu-img info vm1.qcow2                  # 形式・実サイズ・バックファイル確認
qemu-img resize vm1.qcow2 +10G           # 拡張 (ゲスト内でもFS拡張が必要)
qemu-img convert -O qcow2 in.raw out.qcow2   # 形式変換
qemu-img create -f qcow2 -b base.qcow2 -F qcow2 child.qcow2  # 差分イメージ
qemu-img check vm1.qcow2                 # 整合性チェック

# ゲストのディスク内容確認・編集 (libguestfs-tools)
virt-df -d vm1
virt-ls -d vm1 /etc
```

## 7. クローン・削除・バックアップ

```bash
# クローン (元VMは停止しておく)
virt-clone --original vm1 --name vm2 --auto-clone

# 定義のバックアップ
virsh dumpxml vm1 > vm1.xml
virsh define vm1.xml                     # XMLから再登録

# 削除 (ディスクも消す場合は --remove-all-storage)
virsh undefine vm1 --remove-all-storage
# スナップショットがある場合は --snapshots-metadata を追加
```

## 8. ネットワーク

```bash
virsh net-list --all
virsh net-start default
virsh net-autostart default
virsh net-dhcp-leases default            # DHCPで払い出されたIP一覧
virsh net-edit default
virsh domiflist vm1                      # VMのNIC一覧
ip link show virbr0                      # ブリッジ確認
```

## 9. ストレージプール

```bash
virsh pool-list --all
virsh pool-info default
virsh vol-list default                   # プール内ボリューム一覧
virsh vol-create-as default vol1 10G --format qcow2
```

## 10. 監視・トラブルシュート

```bash
virsh domstats vm1                       # CPU/メモリ/ディスク/NIC統計
virsh domblkstat vm1                     # ディスクI/O統計
virsh domifstat vm1 vnet0                # NIC統計
virt-top                                 # VM単位のtop (virt-top パッケージ)

# ログ
journalctl -u libvirtd
ls /var/log/libvirt/qemu/                # VMごとのQEMUログ (vm1.log)
tail -f /var/log/libvirt/qemu/vm1.log

# 接続先 (system / session) の指定
virsh -c qemu:///system list --all
virsh -c qemu:///session list --all      # 一般ユーザーセッションは別管理
```

## 11. ライブマイグレーション

```bash
virsh migrate --live vm1 qemu+ssh://dest-host/system
```

## 運用上の注意点

- `virsh destroy` は削除ではなく強制停止。ディスクが壊れる可能性があるため、通常は `shutdown` を先に試す。
- `undefine` は元に戻せない。実行前に `dumpxml` でXMLをバックアップする。`--remove-all-storage` はディスクイメージも削除する。
- `qemu:///system` と `qemu:///session` は別管理。`virsh list` でVMが見えない場合は接続先の違いを疑う。
- 操作前後の状態確認として、`virsh list --all` と `virsh domstate` を習慣にする。
- 再現性のため、VM定義のXMLはGit管理し、`virt-install` コマンドはスクリプト化する。
