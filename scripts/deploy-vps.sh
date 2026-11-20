#!/bin/bash
set -euo pipefail
umask 022

base=/opt/ozon-fresh/deploy
releases="$base/releases"
service=ozon-fresh.service
node_bin=/opt/ozon-fresh/node-v22.23.5-linux-x64/bin
public_url=https://191.101.210.166
export PATH="$node_bin:/usr/bin:/bin"

if [[ ! ${SSH_ORIGINAL_COMMAND:-} =~ ^deploy\ ([a-f0-9]{40})\ ([1-9][0-9]{0,14})\ ([1-9][0-9]{0,5})$ ]]; then
    echo "Expected: deploy <commit> <run number> <run attempt>" >&2
    exit 2
fi
commit=${BASH_REMATCH[1]}
run=${BASH_REMATCH[2]}
attempt=${BASH_REMATCH[3]}

exec 9>"$base/deploy.lock"
flock -w 45 9
previous=$(readlink -f "$base/current")
test -f "$previous/dist/client/index.html"
if [[ -f "$previous/.deploy-run" ]]; then
    read -r previous_run previous_attempt < "$previous/.deploy-run"
    if (( run < previous_run || (run == previous_run && attempt <= previous_attempt) )); then
        echo "A newer or identical workflow run is already deployed."
        cat >/dev/null
        exit 0
    fi
fi

scratch=$(mktemp -d "$base/upload.XXXXXXXX")
release=
activated=0
committed=0

switch_release() {
    ln -sfn -- "$1" "$scratch/current"
    mv -Tf -- "$scratch/current" "$base/current"
}

verify_release() {
    local expected=$1 asset
    curl -fsS --max-time 5 "$public_url/api/health" | node -e '
        const body = JSON.parse(require("fs").readFileSync(0, "utf8"));
        if (!body.ok || !body.configured || body.app !== "ozon-fresh-week") process.exit(1);
    ' &&
        curl -fsS --max-time 7 "$public_url/" -o "$scratch/index.html" &&
        cmp -s "$expected/dist/client/index.html" "$scratch/index.html" &&
        asset=$(sed -nE 's|.*<script[^>]*src="(/assets/[a-zA-Z0-9_.-]+\.js)".*|\1|p' "$scratch/index.html") &&
        [[ $asset =~ ^/assets/[a-zA-Z0-9_.-]+\.js$ ]] &&
        curl -fsS --max-time 10 "$public_url$asset" -o "$scratch/app.js" &&
        cmp -s "$expected/dist/client$asset" "$scratch/app.js"
}

wait_for_release() {
    local path=$1
    for retry in 1 2 3 4 5; do
        if verify_release "$path"; then
            return 0
        fi
        sleep 2
    done
    return 1
}

finish() {
    local status=$?
    trap - EXIT HUP INT TERM
    if (( activated && ! committed )); then
        echo "Deployment failed. Restoring $previous." >&2
        if switch_release "$previous" && sudo -n /usr/bin/systemctl restart "$service" &&
            wait_for_release "$previous"; then
            echo "Previous release passed HTTPS checks."
        else
            echo "Rollback could not be verified." >&2
        fi
    fi
    if [[ -n $release && $(readlink -f "$base/current") != "$release" && $committed == 0 ]]; then
        rm -rf -- "$release"
    fi
    rm -rf -- "$scratch"
    exit "$status"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM

max_bytes=$((32 * 1024 * 1024))
timeout 90s head -c "$((max_bytes + 1))" > "$scratch/release.tar.gz"
if (( $(stat -c %s "$scratch/release.tar.gz") > max_bytes )); then
    echo "Release archive exceeds 32 MiB." >&2
    exit 1
fi
release=$(mktemp -d "$releases/release-$commit.XXXXXXXX")
tar -xzf "$scratch/release.tar.gz" --no-same-owner --no-same-permissions \
    -C "$release" -- package.json package-lock.json dist
test -s "$release/dist/client/index.html"
test -s "$release/dist/server/index.mjs"
npm ci --prefix "$release" --cache "$base/npm-cache" --omit=dev --ignore-scripts --no-audit --no-fund
printf '%s %s\n' "$run" "$attempt" > "$release/.deploy-run"
chmod 0755 "$release"

activated=1
switch_release "$release"
sudo -n /usr/bin/systemctl restart "$service"
if ! wait_for_release "$release"; then
    echo "The API, HTML, or browser bundle did not pass HTTPS verification." >&2
    exit 1
fi
committed=1
echo "Deployed $commit. HTTPS health, HTML, and browser bundle verified."

for old in "$releases"/release-*; do
    if [[ -d $old && $old != "$release" && $old != "$previous" ]]; then
        rm -rf -- "$old"
    fi
done
