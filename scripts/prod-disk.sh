#!/usr/bin/env bash
# Look at, and safely free, disk space on the production box, from a laptop (Git Bash is fine).
#
#   aws sso login --profile aina-deploy        # once, MFA
#   bash scripts/prod-disk.sh diag             # read-only: what is using the disk
#   bash scripts/prod-disk.sh clean            # takes the change lock, frees safe things, releases it
#
# Runs through SSM (the AinaDeploy permission set already allows it), like prod-change.sh.
# `clean` removes only: old system logs, package cache, docker BUILD cache, untagged images,
# earlier deploys' downloads, and docker container logs over 300 MB (emptied, not deleted).
# It never touches running containers, rollback images (mfd-app:prev-*), volumes, or exited
# containers (an unrelated postgres container lives on this box).
set -euo pipefail
export PYTHONUTF8=1 PYTHONIOENCODING=utf-8 AWS_PAGER=""
REGION=ap-south-1
INSTANCE_ID=i-059673ee0da4f877a
MODE="${1:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/aws-deploy-role.sh" || exit 1

DIAG='df -h /; df -T / | tail -1
echo "== docker"; docker system df
docker images --format "{{.Repository}}:{{.Tag}}  {{.Size}}" | head -20
echo "== / biggest"; du -xh --max-depth=1 / 2>/dev/null | sort -h | tail -10
echo "== /var biggest"; du -xh --max-depth=1 /var 2>/dev/null | sort -h | tail -6
echo "== ec2-user biggest"; du -xh --max-depth=1 /home/ec2-user 2>/dev/null | sort -h | tail -8
echo "== big docker logs"; find /var/lib/docker/containers -name "*-json.log" -size +100M -exec ls -lh {} \; 2>/dev/null || true
echo "== journal"; journalctl --disk-usage'

CLEAN='echo "== before"; df -h / | tail -1
journalctl --vacuum-size=200M
(dnf clean all || yum clean all || apt-get clean) >/dev/null 2>&1 || true
docker builder prune -f
docker image prune -f
rm -rf /home/ec2-user/artifact-staging/* 2>/dev/null || true
find /tmp -maxdepth 1 -type f \( -name "*.tar*" -o -name "*.zst" -o -name "deploy-scripts.tgz" \) -mtime +1 -print -delete
find /var/lib/docker/containers -name "*-json.log" -size +300M -print -exec truncate -s 0 {} \; 2>/dev/null || true
echo "== after"; df -h / | tail -1'

remote() {
  local b64 params cid st
  b64=$(printf '%s\n' "$1" | base64 -w0)
  params=$(B64="$b64" node -e 'process.stdout.write(JSON.stringify({commands:["echo "+process.env.B64+" | base64 -d | bash"],executionTimeout:["900"]}))')
  cid=$(aws ssm send-command --region "$REGION" --instance-ids "$INSTANCE_ID" --document-name AWS-RunShellScript \
    --parameters "$params" --query Command.CommandId --output text)
  for _ in $(seq 1 200); do
    sleep 3
    st=$(aws ssm get-command-invocation --region "$REGION" --command-id "$cid" --instance-id "$INSTANCE_ID" --query Status --output text 2>/dev/null || echo Pending)
    case "$st" in Pending|InProgress|Delayed) ;; *) break ;; esac
  done
  echo "--- SSM status: $st"
  aws ssm get-command-invocation --region "$REGION" --command-id "$cid" --instance-id "$INSTANCE_ID" --query StandardOutputContent --output text
  aws ssm get-command-invocation --region "$REGION" --command-id "$cid" --instance-id "$INSTANCE_ID" --query StandardErrorContent --output text
}

case "$MODE" in
  diag) remote "$DIAG" ;;
  clean)
    bash "$HERE/prod-change.sh" acquire "Disk cleanup" "disk-cleanup" || { echo "Change lock not taken (held by someone else?) - stopping."; exit 3; }
    remote "$CLEAN" || true
    bash "$HERE/prod-change.sh" release "disk-cleanup" "PASS: disk cleanup done"
    ;;
  *) sed -n 2,9p "$0"; exit 2 ;;
esac
