#!/usr/bin/env bash

set -u -o pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_ID="$(date +"%Y%m%d-%H%M%S")"
OUTPUT_ROOT="$ROOT_DIR/logs/network-optimize"
MAX_ITERATIONS=20
MAX_SIZE=32
MAX_COUNT=1000
TARGET_MS=10000
MIN_COMBINED_R2=0.92
SIZE_SAMPLES="2,3,4,8,12,16,20,24,28,32"
COUNT_SAMPLES="1,4,8,10,25,50,100,200,400,600,800,1000"
REPETITIONS=1
PROCESSING_LATENCY=0
ROUTING_LATENCY=0
MODEL=""
CODEX_BIN="codex"
DRY_RUN=0
PROTECTED_FILES=("$ROOT_DIR/examples/network.unim")

usage() {
  cat <<'EOF'
Usage: ./scripts/networkOptimizeLoop.sh [options]

Runs iterative Codex optimization passes for examples/network.unim.
Each iteration:
1. benchmarks sampled size/count sweeps against the target when build/runtime state allows it
2. prompts Codex to review seeded notes, related code, and optimize
3. records a new note file for the next iteration
4. re-builds and verifies the target again

Options:
  --run-id <id>                 Reuse a stable run directory name
  --output-root <dir>           Root directory for generated logs/reports
  --max-iterations <n>          Stop after n Codex iterations if target not met
  --max-size <n>                Maximum network size target
  --max-count <n>               Maximum packet count target
  --target-ms <n>               Worst sampled case wall-time target in ms
  --min-combined-r2 <x>         Minimum R^2 for size^2 + count fit proxy
  --size-samples <csv>          Size sweep samples (network example requires size >= 2)
  --count-samples <csv>         Count sweep samples, max count always appended
  --repetitions <n>             Benchmark repetitions per sampled case
  --processing-latency <n>      Network example processing latency argument
  --routing-latency <n>         Network example routing latency argument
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
    --max-size)
      MAX_SIZE="$2"
      shift 2
      ;;
    --max-count)
      MAX_COUNT="$2"
      shift 2
      ;;
    --target-ms)
      TARGET_MS="$2"
      shift 2
      ;;
    --min-combined-r2)
      MIN_COMBINED_R2="$2"
      shift 2
      ;;
    --size-samples)
      SIZE_SAMPLES="$2"
      shift 2
      ;;
    --count-samples)
      COUNT_SAMPLES="$2"
      shift 2
      ;;
    --repetitions)
      REPETITIONS="$2"
      shift 2
      ;;
    --processing-latency)
      PROCESSING_LATENCY="$2"
      shift 2
      ;;
    --routing-latency)
      ROUTING_LATENCY="$2"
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

run_build() {
  local log_path="$1"
  (
    cd "$ROOT_DIR"
    npm run build
  ) >"$log_path" 2>&1
}

run_benchmark() {
  local json_path="$1"
  local markdown_path="$2"
  local log_path="$3"

  (
    cd "$ROOT_DIR"
    node ./scripts/networkBenchmark.mjs \
      --max-size "$MAX_SIZE" \
      --max-count "$MAX_COUNT" \
      --target-ms "$TARGET_MS" \
      --min-combined-r2 "$MIN_COMBINED_R2" \
      --size-samples "$SIZE_SAMPLES" \
      --count-samples "$COUNT_SAMPLES" \
      --repetitions "$REPETITIONS" \
      --processing-latency "$PROCESSING_LATENCY" \
      --routing-latency "$ROUTING_LATENCY" \
      --output "$json_path" \
      --markdown "$markdown_path" \
      --assert-target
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

describe_build_status() {
  local status="$1"
  if [[ "$status" -eq 0 ]]; then
    echo "success"
  else
    echo "failed (exit $status)"
  fi
}

describe_benchmark_status() {
  local status="$1"
  if [[ -z "$status" ]]; then
    echo "skipped"
  elif [[ "$status" -eq 0 ]]; then
    echo "target_met"
  elif [[ "$status" -eq 2 ]]; then
    echo "target_not_met"
  else
    echo "failed (exit $status)"
  fi
}

create_note_skeleton() {
  local iteration="$1"
  local note_path="$2"
  local current_report="$3"
  local current_report_markdown="$4"
  local previous_note="$5"

  cat >"$note_path" <<EOF
# Iteration $(printf "%03d" "$iteration")

## Inputs

- current benchmark report json: ${current_report:-none}
- current benchmark report markdown: ${current_report_markdown:-none}
- previous note: ${previous_note:-none}

## Summary

TODO

## Changes made

TODO

## Benchmark interpretation

TODO

## Next iteration ideas

TODO
EOF
}

create_initial_note_from_tasks() {
  local note_path="$1"
  local current_report="$2"
  local current_report_markdown="$3"
  local build_log="$4"
  local build_status="$5"
  local benchmark_log="$6"
  local benchmark_status="$7"
  local tasks_excerpt

  tasks_excerpt="$(
    awk '
      /^- \[\] improve effect handlers performance$/ { capture = 1 }
      capture && /^- \[\] / && $0 != "- [] improve effect handlers performance" { exit }
      capture { print }
    ' "$ROOT_DIR/Tasks.md"
  )"

  cat >"$note_path" <<EOF
# Iteration 000 Seed Note

## Purpose

Bootstrap network-optimization loop from \`Tasks.md\` once, then pass notes forward between iterations instead of re-reading task backlog every round.

## Inputs

- source tasks file: $ROOT_DIR/Tasks.md
- initial build log: ${build_log:-none}
- initial build status: $(describe_build_status "$build_status")
- baseline benchmark log: ${benchmark_log:-none}
- baseline benchmark status: $(describe_benchmark_status "$benchmark_status")
- baseline report json: ${current_report:-none}
- baseline report markdown: ${current_report_markdown:-none}

## Relevant Tasks Excerpt

\`\`\`text
${tasks_excerpt}
\`\`\`

## Initial Focus

- Effect handler overhead is main suspected bottleneck in network example.
- Suggested investigation path from backlog: benchmark current behavior first, then optimize plain injected values, environment rollback, continuation representation, and mask/handler normalization.
- Review focused code before changes: network example, evaluator effect runtime, environment snapshots, continuation propagation, and concurrency helpers.

## Handoff To Iteration 001

- Use this note as prior context.
- Compare new measurements against baseline report.
- Replace hypotheses here with concrete findings in later iteration notes.
EOF
}

append_controller_footer() {
  local note_path="$1"
  local build_log="$2"
  local benchmark_json="$3"
  local benchmark_markdown="$4"
  local benchmark_log="$5"
  local status_label="$6"
  local protected_status="${7:-not_checked}"
  local protected_files="${8:-none}"

  cat >>"$note_path" <<EOF

## Controller verification

- status: $status_label
- build log: $build_log
- verified report json: ${benchmark_json:-none}
- verified report markdown: ${benchmark_markdown:-none}
- benchmark log: ${benchmark_log:-none}
- protected files status: ${protected_status}
- protected files restored: ${protected_files}
EOF
}

write_prompt() {
  local iteration="$1"
  local prompt_path="$2"
  local note_path="$3"
  local current_report="$4"
  local current_report_markdown="$5"
  local previous_note="$6"

  cat >"$prompt_path" <<EOF
You are running iteration $(printf "%03d" "$iteration") of an automated network-example optimization loop in /home/roman/code/parser/miniuni.

Goal:
- optimize the network example toward O(size^2 + count) behavior
- reach wall time <= ${TARGET_MS} ms for sampled workloads covering sizes up to ${MAX_SIZE} and counts up to ${MAX_COUNT}
- complexity proxy is the benchmark fit against size^2 + count from scripts/networkBenchmark.mjs

Required review inputs:
- current benchmark report json: ${current_report:-none}
- current benchmark report markdown: ${current_report_markdown:-none}
- ${previous_note:-"(missing previous note)"}

You must review all related code before changing anything. Start from these likely hotspots, then expand as needed:
- examples/network.unim
- bench/networkExample.bench.ts
- bench/concurrency.bench.ts
- bench/effect.bench.ts
- src/evaluate/eval.ts
- src/evaluate/index.ts
- src/evaluate/compile.ts
- src/environment.ts
- src/values.ts
- src/std/concurrency.ts

Constraints:
- You may apply code changes without asking for approval.
- Keep build green.
- Use the existing benchmark tooling: scripts/networkBenchmark.mjs and scripts/runNetworkCase.mjs.
- Do not modify examples/network.unim.
- At the end of the iteration, update ${note_path} with concrete notes for the next iteration.
- Note must contain: benchmark interpretation, bottlenecks, exact code areas changed, unresolved risks, and next actions.
- Do not commit.

Suggested workflow:
1. Read current benchmark report and previous note.
2. Inspect related runtime/network code.
3. Make the smallest defensible optimization steps.
4. Run build and benchmark as needed to verify progress.
5. Write the note file for the next iteration.
EOF
}

echo "run dir: $RUN_DIR"

INITIAL_BUILD_LOG="$LOG_DIR/iteration-000-build.log"
run_build "$INITIAL_BUILD_LOG"
INITIAL_BUILD_STATUS=$?
if [[ "$INITIAL_BUILD_STATUS" -ne 0 ]]; then
  echo "initial build failed; continuing loop with note context. See $INITIAL_BUILD_LOG"
fi

BASELINE_JSON="$REPORT_DIR/iteration-000-baseline.json"
BASELINE_MD="$REPORT_DIR/iteration-000-baseline.md"
BASELINE_LOG="$LOG_DIR/iteration-000-benchmark.log"
BASELINE_STATUS=""
CURRENT_REPORT=""
CURRENT_REPORT_MARKDOWN=""
if [[ "$INITIAL_BUILD_STATUS" -eq 0 ]]; then
  run_benchmark "$BASELINE_JSON" "$BASELINE_MD" "$BASELINE_LOG"
  BASELINE_STATUS=$?

  if [[ "$BASELINE_STATUS" -eq 0 ]]; then
    echo "target already met on baseline"
    echo "baseline report: $BASELINE_JSON"
    exit 0
  fi

  if [[ "$BASELINE_STATUS" -eq 2 ]]; then
    CURRENT_REPORT="$BASELINE_JSON"
    CURRENT_REPORT_MARKDOWN="$BASELINE_MD"
  else
    echo "initial benchmark failed; continuing loop with note context. See $BASELINE_LOG"
  fi
else
  echo "skipping baseline benchmark because initial build failed"
fi

INITIAL_NOTE="$NOTE_DIR/iteration-000.md"
create_initial_note_from_tasks \
  "$INITIAL_NOTE" \
  "$CURRENT_REPORT" \
  "$CURRENT_REPORT_MARKDOWN" \
  "$INITIAL_BUILD_LOG" \
  "$INITIAL_BUILD_STATUS" \
  "$BASELINE_LOG" \
  "$BASELINE_STATUS"
PREVIOUS_NOTE="$INITIAL_NOTE"

for ((iteration = 1; iteration <= MAX_ITERATIONS; iteration++)); do
  NOTE_PATH="$NOTE_DIR/iteration-$(printf "%03d" "$iteration").md"
  PROMPT_PATH="$PROMPT_DIR/iteration-$(printf "%03d" "$iteration").md"
  CODEX_LOG="$LOG_DIR/iteration-$(printf "%03d" "$iteration")-codex.log"
  CODEX_LAST="$LOG_DIR/iteration-$(printf "%03d" "$iteration")-last-message.txt"
  PROTECTED_BACKUP_DIR="$LOG_DIR/iteration-$(printf "%03d" "$iteration")-protected"
  BUILD_LOG="$LOG_DIR/iteration-$(printf "%03d" "$iteration")-build.log"
  VERIFIED_JSON="$REPORT_DIR/iteration-$(printf "%03d" "$iteration")-verified.json"
  VERIFIED_MD="$REPORT_DIR/iteration-$(printf "%03d" "$iteration")-verified.md"
  VERIFIED_LOG="$LOG_DIR/iteration-$(printf "%03d" "$iteration")-benchmark.log"

  create_note_skeleton \
    "$iteration" \
    "$NOTE_PATH" \
    "$CURRENT_REPORT" \
    "$CURRENT_REPORT_MARKDOWN" \
    "$PREVIOUS_NOTE"
  write_prompt \
    "$iteration" \
    "$PROMPT_PATH" \
    "$NOTE_PATH" \
    "$CURRENT_REPORT" \
    "$CURRENT_REPORT_MARKDOWN" \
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
      "" \
      "$CODEX_LOG" \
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
      "" \
      "" \
      "build_failed" \
      "$PROTECTED_STATUS" \
      "$PROTECTED_FILES_RESTORED"
    PREVIOUS_NOTE="$NOTE_PATH"
    echo "build failed after iteration $(printf "%03d" "$iteration"); see $BUILD_LOG"
    continue
  fi

  run_benchmark "$VERIFIED_JSON" "$VERIFIED_MD" "$VERIFIED_LOG"
  BENCH_STATUS=$?

  if [[ "$BENCH_STATUS" -eq 0 ]]; then
    append_controller_footer \
      "$NOTE_PATH" \
      "$BUILD_LOG" \
      "$VERIFIED_JSON" \
      "$VERIFIED_MD" \
      "$VERIFIED_LOG" \
      "target_met" \
      "$PROTECTED_STATUS" \
      "$PROTECTED_FILES_RESTORED"
    echo "target met after iteration $(printf "%03d" "$iteration")"
    echo "verified report: $VERIFIED_JSON"
    exit 0
  fi

  if [[ "$BENCH_STATUS" -ne 2 ]]; then
    append_controller_footer \
      "$NOTE_PATH" \
      "$BUILD_LOG" \
      "" \
      "" \
      "$VERIFIED_LOG" \
      "benchmark_failed" \
      "$PROTECTED_STATUS" \
      "$PROTECTED_FILES_RESTORED"
    PREVIOUS_NOTE="$NOTE_PATH"
    echo "benchmark failed after iteration $(printf "%03d" "$iteration"); see $VERIFIED_LOG"
    continue
  fi

  append_controller_footer \
    "$NOTE_PATH" \
    "$BUILD_LOG" \
    "$VERIFIED_JSON" \
    "$VERIFIED_MD" \
    "$VERIFIED_LOG" \
    "target_not_met" \
    "$PROTECTED_STATUS" \
    "$PROTECTED_FILES_RESTORED"
  CURRENT_REPORT="$VERIFIED_JSON"
  CURRENT_REPORT_MARKDOWN="$VERIFIED_MD"
  PREVIOUS_NOTE="$NOTE_PATH"

  echo "target still not met after iteration $(printf "%03d" "$iteration")"
done

echo "max iterations reached without meeting target"
echo "last note: ${PREVIOUS_NOTE:-none}"
exit 1
