#!/usr/bin/env bash

set -u -o pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_ID="$(date +"%Y%m%d-%H%M%S")"
OUTPUT_ROOT="$ROOT_DIR/logs/taskset-loop"
MAX_ITERATIONS=20
MODEL=""
CODEX_BIN="codex"
DRY_RUN=0
TASKSET_FILE="$ROOT_DIR/TaskSet.md"
PROTECTED_FILES=("$ROOT_DIR/scripts/taskSetLoop.sh")

usage() {
  cat <<'EOF'
Usage: ./scripts/taskSetLoop.sh [options]

Runs iterative Codex passes to complete TaskSet.md.
Each iteration:
1. reads TaskSet.md status and seeded notes
2. prompts Codex to complete another coherent slice of the remaining checklist
3. records a new note file for the next iteration
4. re-runs build and test to verify progress

Options:
  --run-id <id>                 Reuse a stable run directory name
  --output-root <dir>           Root directory for generated logs/reports
  --max-iterations <n>          Stop after n Codex iterations if tasks remain
  --model <name>                Optional codex model override
  --codex-bin <path>            Codex executable to invoke
  --dry-run                     Generate baseline + first prompt, skip Codex
  --help                        Show this message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --run-id)
      RUN_ID="$2"
      shift 2
      ;;
    --output-root)
      OUTPUT_ROOT="$2"
      shift 2
      ;;
    --max-iterations)
      MAX_ITERATIONS="$2"
      shift 2
      ;;
    --model)
      MODEL="$2"
      shift 2
      ;;
    --codex-bin)
      CODEX_BIN="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --help)
      usage
      exit 0
      ;;
    *)
      echo "unknown argument: $1" >&2
      usage
      exit 1
      ;;
  esac
done

RUN_DIR="$OUTPUT_ROOT/$RUN_ID"
REPORT_DIR="$RUN_DIR/reports"
NOTE_DIR="$RUN_DIR/notes"
PROMPT_DIR="$RUN_DIR/prompts"
LOG_DIR="$RUN_DIR/logs"

mkdir -p "$REPORT_DIR" "$NOTE_DIR" "$PROMPT_DIR" "$LOG_DIR"

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "missing required command: $1" >&2
    exit 1
  fi
}

require_command node
require_command npm
require_command "$CODEX_BIN"

if [[ ! -f "$TASKSET_FILE" ]]; then
  echo "missing TaskSet file: $TASKSET_FILE" >&2
  exit 1
fi

run_build() {
  local log_path="$1"
  (
    cd "$ROOT_DIR"
    npm run build
  ) >"$log_path" 2>&1
}

run_test() {
  local log_path="$1"
  (
    cd "$ROOT_DIR"
    npm test
  ) >"$log_path" 2>&1
}

snapshot_protected_files() {
  local backup_dir="$1"
  local index=0

  mkdir -p "$backup_dir"
  for file in "${PROTECTED_FILES[@]}"; do
    if [[ -f "$file" ]]; then
      cp "$file" "$backup_dir/$index"
    fi
    index=$((index + 1))
  done
}

restore_protected_files_if_changed() {
  local backup_dir="$1"
  local changed=()
  local index=0

  for file in "${PROTECTED_FILES[@]}"; do
    local backup="$backup_dir/$index"
    if [[ -f "$backup" ]] && ! cmp -s "$file" "$backup"; then
      cp "$backup" "$file"
      changed+=("$file")
    fi
    index=$((index + 1))
  done

  if [[ "${#changed[@]}" -gt 0 ]]; then
    printf '%s\n' "${changed[@]}"
    return 0
  fi

  return 1
}

describe_status() {
  local status="$1"
  if [[ "$status" -eq 0 ]]; then
    echo "success"
  else
    echo "failed (exit $status)"
  fi
}

taskset_pending_count() {
  grep -c '^- \[\] ' "$TASKSET_FILE" || true
}

taskset_completed_count() {
  grep -c '^- \[[xX]\] ' "$TASKSET_FILE" || true
}

taskset_total_count() {
  local pending completed
  pending="$(taskset_pending_count)"
  completed="$(taskset_completed_count)"
  echo $((pending + completed))
}

taskset_is_complete() {
  [[ "$(taskset_pending_count)" -eq 0 ]]
}

write_taskset_report() {
  local report_path="$1"
  local pending completed total pending_items

  pending="$(taskset_pending_count)"
  completed="$(taskset_completed_count)"
  total="$(taskset_total_count)"
  pending_items="$(awk '/^- \[\] / { print }' "$TASKSET_FILE")"

  cat >"$report_path" <<EOF
# TaskSet Status

- source: $TASKSET_FILE
- total tasks: $total
- completed tasks: $completed
- pending tasks: $pending

## Pending Tasks

\`\`\`text
${pending_items:-none}
\`\`\`
EOF
}

create_note_skeleton() {
  local iteration="$1"
  local note_path="$2"
  local current_taskset_report="$3"
  local previous_note="$4"

  cat >"$note_path" <<EOF
# Iteration $(printf "%03d" "$iteration")

## Inputs

- current taskset report: ${current_taskset_report:-none}
- previous note: ${previous_note:-none}

## Summary

TODO

## Changes made

TODO

## TaskSet progress

TODO

## Verification

TODO

## Next iteration ideas

TODO
EOF
}

create_initial_note_from_taskset() {
  local note_path="$1"
  local current_taskset_report="$2"
  local build_log="$3"
  local build_status="$4"
  local test_log="$5"
  local test_status="$6"
  local taskset_contents pending completed total

  taskset_contents="$(cat "$TASKSET_FILE")"
  pending="$(taskset_pending_count)"
  completed="$(taskset_completed_count)"
  total="$(taskset_total_count)"

  cat >"$note_path" <<EOF
# Iteration 000 Seed Note

## Purpose

Bootstrap TaskSet completion loop from \`TaskSet.md\` once, then pass notes forward between iterations instead of re-reading broader project backlog every round.

## Inputs

- source task file: $TASKSET_FILE
- initial taskset report: ${current_taskset_report:-none}
- initial build log: ${build_log:-none}
- initial build status: $(describe_status "$build_status")
- initial test log: ${test_log:-none}
- initial test status: $(describe_status "$test_status")
- total tasks: $total
- completed tasks: $completed
- pending tasks: $pending

## Current TaskSet

\`\`\`text
${taskset_contents}
\`\`\`

## Initial Focus

- Complete remaining unchecked TaskSet items with real code and test changes.
- Prefer coherent slices that can be verified by build and test.
- Activate existing TODO test cases when implementation is ready instead of adding vague notes.

## Handoff To Iteration 001

- Use this note as prior context.
- Update \`TaskSet.md\` directly as items are completed.
- Replace seed assumptions with concrete findings and remaining blockers.
EOF
}

append_controller_footer() {
  local note_path="$1"
  local build_log="$2"
  local test_log="$3"
  local taskset_report="$4"
  local status_label="$5"
  local protected_status="${6:-not_checked}"
  local protected_files="${7:-none}"
  local pending completed total

  pending="$(taskset_pending_count)"
  completed="$(taskset_completed_count)"
  total="$(taskset_total_count)"

  cat >>"$note_path" <<EOF

## Controller verification

- status: $status_label
- build log: ${build_log:-none}
- test log: ${test_log:-none}
- verified taskset report: ${taskset_report:-none}
- total tasks: $total
- completed tasks: $completed
- pending tasks: $pending
- protected files status: ${protected_status}
- protected files restored: ${protected_files}
EOF
}

write_prompt() {
  local iteration="$1"
  local prompt_path="$2"
  local note_path="$3"
  local current_taskset_report="$4"
  local previous_note="$5"

  cat >"$prompt_path" <<EOF
You are running iteration $(printf "%03d" "$iteration") of an automated TaskSet completion loop in /home/roman/code/parser/miniuni.

Goal:
- complete every remaining unchecked item in TaskSet.md
- keep build green
- keep test suite green

Required review inputs:
- TaskSet.md
- current taskset report: ${current_taskset_report:-none}
- ${previous_note:-"(missing previous note)"}

You must review all related code before changing anything. Start from these likely hotspots, then expand as needed:
- TaskSet.md
- tests/error.test.ts
- tests/ast.test.ts
- tests/tokens.test.ts
- src/tokens.ts
- src/parser.ts
- src/ast.ts
- src/errors.ts

Constraints:
- You may apply code changes without asking for approval.
- Update TaskSet.md directly as items are completed.
- Keep build green.
- Keep tests green.
- Do not modify scripts/taskSetLoop.sh.
- At the end of the iteration, update ${note_path} with concrete notes for the next iteration.
- Note must contain: completed checklist items, exact code and tests changed, current verification status, unresolved blockers, and next actions.
- Do not commit.

Suggested workflow:
1. Read TaskSet.md, current taskset report, and previous note.
2. Pick a coherent slice of remaining unchecked items.
3. Inspect related parser / lexer / tests before edits.
4. Implement and activate tests as needed.
5. Run build and tests to verify progress.
6. Update TaskSet.md and the note file.
EOF
}

echo "run dir: $RUN_DIR"

INITIAL_TASKSET_REPORT="$REPORT_DIR/iteration-000-taskset.md"
write_taskset_report "$INITIAL_TASKSET_REPORT"
CURRENT_TASKSET_REPORT="$INITIAL_TASKSET_REPORT"

INITIAL_BUILD_LOG="$LOG_DIR/iteration-000-build.log"
run_build "$INITIAL_BUILD_LOG"
INITIAL_BUILD_STATUS=$?
if [[ "$INITIAL_BUILD_STATUS" -ne 0 ]]; then
  echo "initial build failed; continuing loop with note context. See $INITIAL_BUILD_LOG"
fi

INITIAL_TEST_LOG="$LOG_DIR/iteration-000-test.log"
if [[ "$INITIAL_BUILD_STATUS" -eq 0 ]]; then
  run_test "$INITIAL_TEST_LOG"
  INITIAL_TEST_STATUS=$?
  if [[ "$INITIAL_TEST_STATUS" -ne 0 ]]; then
    echo "initial test run failed; continuing loop with note context. See $INITIAL_TEST_LOG"
  fi
else
  INITIAL_TEST_STATUS=1
  echo "skipping initial test run because initial build failed"
fi

if taskset_is_complete && [[ "$INITIAL_BUILD_STATUS" -eq 0 ]] && [[ "$INITIAL_TEST_STATUS" -eq 0 ]]; then
  echo "TaskSet already complete with green build and tests"
  echo "taskset report: $INITIAL_TASKSET_REPORT"
  exit 0
fi

INITIAL_NOTE="$NOTE_DIR/iteration-000.md"
create_initial_note_from_taskset \
  "$INITIAL_NOTE" \
  "$CURRENT_TASKSET_REPORT" \
  "$INITIAL_BUILD_LOG" \
  "$INITIAL_BUILD_STATUS" \
  "$INITIAL_TEST_LOG" \
  "$INITIAL_TEST_STATUS"
PREVIOUS_NOTE="$INITIAL_NOTE"

for ((iteration = 1; iteration <= MAX_ITERATIONS; iteration++)); do
  NOTE_PATH="$NOTE_DIR/iteration-$(printf "%03d" "$iteration").md"
  PROMPT_PATH="$PROMPT_DIR/iteration-$(printf "%03d" "$iteration").md"
  CODEX_LOG="$LOG_DIR/iteration-$(printf "%03d" "$iteration")-codex.log"
  CODEX_LAST="$LOG_DIR/iteration-$(printf "%03d" "$iteration")-last-message.txt"
  PROTECTED_BACKUP_DIR="$LOG_DIR/iteration-$(printf "%03d" "$iteration")-protected"
  TASKSET_REPORT="$REPORT_DIR/iteration-$(printf "%03d" "$iteration")-taskset.md"
  BUILD_LOG="$LOG_DIR/iteration-$(printf "%03d" "$iteration")-build.log"
  TEST_LOG="$LOG_DIR/iteration-$(printf "%03d" "$iteration")-test.log"

  create_note_skeleton \
    "$iteration" \
    "$NOTE_PATH" \
    "$CURRENT_TASKSET_REPORT" \
    "$PREVIOUS_NOTE"
  write_prompt \
    "$iteration" \
    "$PROMPT_PATH" \
    "$NOTE_PATH" \
    "$CURRENT_TASKSET_REPORT" \
    "$PREVIOUS_NOTE"

  if [[ "$DRY_RUN" == "1" ]]; then
    echo "dry run prepared prompt: $PROMPT_PATH"
    echo "dry run prepared note skeleton: $NOTE_PATH"
    exit 0
  fi

  snapshot_protected_files "$PROTECTED_BACKUP_DIR"
  CODEX_CMD=("$CODEX_BIN" exec --full-auto -C "$ROOT_DIR" -o "$CODEX_LAST")
  if [[ -n "$MODEL" ]]; then
    CODEX_CMD+=(--model "$MODEL")
  fi

  echo "starting codex iteration $(printf "%03d" "$iteration")"
  "${CODEX_CMD[@]}" - <"$PROMPT_PATH" | tee "$CODEX_LOG"
  CODEX_STATUS=${PIPESTATUS[0]}
  write_taskset_report "$TASKSET_REPORT"
  CURRENT_TASKSET_REPORT="$TASKSET_REPORT"
  PROTECTED_STATUS="unchanged"
  PROTECTED_FILES_RESTORED="none"
  if PROTECTED_RESTORE_OUTPUT="$(restore_protected_files_if_changed "$PROTECTED_BACKUP_DIR")"; then
    PROTECTED_STATUS="restored"
    PROTECTED_FILES_RESTORED="$(printf '%s' "$PROTECTED_RESTORE_OUTPUT" | tr '\n' ',' | sed 's/,$//')"
    echo "protected files restored after iteration $(printf "%03d" "$iteration"): $PROTECTED_FILES_RESTORED"
  fi

  if [[ "$CODEX_STATUS" -ne 0 ]]; then
    append_controller_footer \
      "$NOTE_PATH" \
      "" \
      "" \
      "$TASKSET_REPORT" \
      "codex_failed" \
      "$PROTECTED_STATUS" \
      "$PROTECTED_FILES_RESTORED"
    PREVIOUS_NOTE="$NOTE_PATH"
    echo "codex failed in iteration $(printf "%03d" "$iteration"); see $CODEX_LOG"
    continue
  fi

  if ! run_build "$BUILD_LOG"; then
    append_controller_footer \
      "$NOTE_PATH" \
      "$BUILD_LOG" \
      "" \
      "$TASKSET_REPORT" \
      "build_failed" \
      "$PROTECTED_STATUS" \
      "$PROTECTED_FILES_RESTORED"
    PREVIOUS_NOTE="$NOTE_PATH"
    echo "build failed after iteration $(printf "%03d" "$iteration"); see $BUILD_LOG"
    continue
  fi

  if ! run_test "$TEST_LOG"; then
    append_controller_footer \
      "$NOTE_PATH" \
      "$BUILD_LOG" \
      "$TEST_LOG" \
      "$TASKSET_REPORT" \
      "test_failed" \
      "$PROTECTED_STATUS" \
      "$PROTECTED_FILES_RESTORED"
    PREVIOUS_NOTE="$NOTE_PATH"
    echo "tests failed after iteration $(printf "%03d" "$iteration"); see $TEST_LOG"
    continue
  fi

  if taskset_is_complete; then
    append_controller_footer \
      "$NOTE_PATH" \
      "$BUILD_LOG" \
      "$TEST_LOG" \
      "$TASKSET_REPORT" \
      "taskset_complete" \
      "$PROTECTED_STATUS" \
      "$PROTECTED_FILES_RESTORED"
    echo "TaskSet complete after iteration $(printf "%03d" "$iteration")"
    echo "verified taskset report: $TASKSET_REPORT"
    exit 0
  fi

  append_controller_footer \
    "$NOTE_PATH" \
    "$BUILD_LOG" \
    "$TEST_LOG" \
    "$TASKSET_REPORT" \
    "taskset_not_complete" \
    "$PROTECTED_STATUS" \
    "$PROTECTED_FILES_RESTORED"
  PREVIOUS_NOTE="$NOTE_PATH"

  echo "TaskSet still has pending items after iteration $(printf "%03d" "$iteration")"
done

echo "max iterations reached without completing TaskSet"
echo "last note: ${PREVIOUS_NOTE:-none}"
exit 1
