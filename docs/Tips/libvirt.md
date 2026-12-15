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

### 停止中のCP-1とWorker-1をバックアップする

Ubuntuホストで、両VMの仮想ディスク・永続定義XML・cloud-init ISOをまとめて保存する。停止後に `domblklist --inactive --details` で接続ディスクを、`qemu-img info --backing-chain` でqcow2に依存ファイルがないことを確認する。コピーが終わるまで両VMを停止したままにする。

```bash
(
  set -euo pipefail
  export LC_ALL=C
  umask 077

  for vm in CP-1 Worker-1; do
    if [[ $(virsh -r -c qemu:///system domstate "$vm") != "shut off" ]]; then
      printf '%s must be shut off before backup.\n' "$vm" >&2
      exit 1
    fi
  done

  images=/var/lib/libvirt/images
  mkdir -p "$HOME/vm-backups"
  backup=$(mktemp -d "$HOME/vm-backups/recipe-platform-$(date +%F)-XXXXXX")

  for vm in CP-1 Worker-1; do
    virsh -r -c qemu:///system dumpxml "$vm" --inactive > "$backup/$vm.xml"
    for file in "$vm.qcow2" "$vm-seed.iso"; do
      cp --sparse=always --reflink=never "$images/$file" "$backup/$file"
      cmp "$images/$file" "$backup/$file"
    done
    qemu-img check "$backup/$vm.qcow2"
  done

  ls -lh "$backup"
  printf 'Backup verified: %s\n' "$backup"
)
```

一覧に計6ファイルが揃い、最後に `Backup verified:` と保存先が表示されることを確認する。2026-12-12にユーザーが取得し、Codexが元ファイルと永続定義XMLとの一致、両qcow2の整合性を確認した。

### 復元コピーの起動とWorker-1の正常停止を確認する

2026-12-13にユーザーが停止中の両VMの元qcow2を退避し、バックアップから作ったコピーを元のディスク参照先に配置して起動した。コントロールプレーンの起動からWorkerの起動までに猶予時間を超えたため、単体Podが削除された。ユーザーは `kubectl apply -f kubernetes/base/replicaset.yaml` でWebをReplicaSetとして配備した。

2026-12-14の停止テストでは、ACPIが無効だったためゲストの電源断要求が `halt` に切り替わり、QEMUプロセスが残った。Codexは両vCPUの停止を確認してから、Ubuntuホストで `virsh -c qemu:///system destroy Worker-1` を実行し、`domstate` が `shut off` になることを確認した。

ホストで `virsh -r -c qemu:///system dumpxml Worker-1 --inactive` をファイルへ保存し、コピーの `<features>` に `<acpi/>` を追加した。`virt-xml-validate <XMLファイル> domain` で構文を検証し、停止中に `virsh -c qemu:///system define --validate <XMLファイル>` で登録した。再取得した永続定義を比較し、変更がACPIの追加だけであることを確認した。Git管理の `infra/libvirt/domains/Worker-1.xml` にも同じ設定を反映した。

ホストで `virsh -c qemu:///system start Worker-1` を実行し、起動後に `virsh -c qemu:///system shutdown Worker-1 --mode acpi` で正常停止を要求する。`virsh -r -c qemu:///system domstate Worker-1 --reason` が `shut off (shutdown)` になることを確認してから、再度起動する。

`kubectl get nodes` で両ノードが `Ready`、`kubectl -n recipe-app get rs,pod -o wide` でReplicaSetのPodが `1/1 Running` であることを確認する。Codexはこれらに加え、[Serviceへのポート転送](deploy_conatiner.md#5-vm再起動後の確認)経由でトップページのHTTP 200を確認した。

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
