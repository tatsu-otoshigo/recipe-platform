#!/usr/bin/env bash

# 対話シェルとして読み込まれた場合だけ履歴保存を設定する。
if [[ ${BASH_SOURCE[0]} != "$0" ]]; then
  [[ -f ~/.bashrc ]] && source ~/.bashrc
  HISTFILE=$RECIPE_USER_HISTORY
  export -n HISTFILE
  unset RECIPE_USER_HISTORY
  HISTSIZE=100000
  HISTFILESIZE=200000
  HISTCONTROL=
  HISTIGNORE=
  HISTTIMEFORMAT='%F %T %z '
  set -o history
  shopt -s histappend cmdhist lithist
  history -c
  # 各プロンプトで追記し、ターミナル終了時の履歴消失を減らす。
  if declare -p PROMPT_COMMAND 2>/dev/null | grep -q 'declare -a'; then
    PROMPT_COMMAND+=('history -a')
  else
    PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND; }history -a"
  fi
  printf 'ユーザー操作を記録中: %s\n終了: exit\n' "$HISTFILE"
  return
fi

set -euo pipefail
project_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
umask 077
mkdir -p -- "$project_root/logs/user-shell"
session_dir=$(mktemp -d "$project_root/logs/user-shell/$(date -u +%Y%m%dT%H%M%SZ).XXXXXX")
printf 'actor=user\nstarted_at=%s\ninitial_cwd=%q\n' "$(date -u +%FT%TZ)" "$PWD" > "$session_dir/session.txt"
touch "$session_dir/commands.history"
export RECIPE_USER_HISTORY="$session_dir/commands.history"
exec bash --rcfile "$project_root/scripts/user-shell.bash" -i
