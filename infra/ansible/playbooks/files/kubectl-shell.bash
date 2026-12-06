# よく使う参照操作を短縮する。
alias k='kubectl'
alias kgn='kubectl get nodes -o wide'
alias kgpa='kubectl get pods -A -o wide'
alias kctx='kubectl config current-context'

# kubectl導入前でも読み込めるようにし、導入後のシェルで補完を有効にする。
if command -v kubectl >/dev/null 2>&1; then
    if ! declare -F _init_completion >/dev/null && [ -r /usr/share/bash-completion/bash_completion ]; then
        . /usr/share/bash-completion/bash_completion
    fi
    source <(kubectl completion bash)
    complete -o default -F __start_kubectl k
fi
