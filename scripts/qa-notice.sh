#!/usr/bin/env bash
# Tells the operator about the scheduled full QA (D-208): one open issue while it fails, closed when
# it passes again. GitHub mails the repository's owner about it, so a red run is not only on the
# Actions page. Used by .github/workflows/full-qa.yml; needs GH_TOKEN with "issues: write".
#   JOB_STATUS     success | failure | cancelled
#   REPORT_IS_NEW  true when this run wrote reports/qa/latest.json (else the file is the committed one)
set -euo pipefail

title='전체 검사 실패 (Full QA failed)'
repo="repos/$GITHUB_REPOSITORY"
run="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
report=reports/qa/latest.json
number=$(gh api "$repo/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100" | jq -r --arg title "$title" '[.[] | select(.title == $title and .pull_request == null)][0].number // empty')

if [ "$JOB_STATUS" = success ]; then
  [ -n "$number" ] || exit 0
  gh api "$repo/issues/$number/comments" -f body="다시 모두 통과했습니다: $run" > /dev/null
  gh api -X PATCH "$repo/issues/$number" -f state=closed > /dev/null
  exit 0
fi

if [ "${REPORT_IS_NEW:-}" = true ] && [ -f "$report" ]; then
  body=$(jq -r '"테스트 \(.totals.tests)개 가운데 \(.totals.failed)개가 실패했습니다.\n\n" + ([.steps[] | select(.ok | not) | "- 단계: \(.name)"] + [.failures[:20][] | "- \(.title)"] | join("\n"))' "$report")
else
  body='검사가 끝까지 돌지 못했습니다(설치, 취소 또는 시간 초과).'
fi
body="매주 도는 전체 검사가 실패했습니다. 배포를 막지는 않습니다.

$body

기록: $run"

if [ -n "$number" ]; then
  gh api "$repo/issues/$number/comments" -f body="$body" > /dev/null
else
  gh api "$repo/issues" -f title="$title" -f body="$body" > /dev/null
fi
