#!/bin/sh
set -eu

repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$repo_root"

for source_file in relist.js prep-voice.js photo-match.js prep-cover.js prep-flow.js photo-adjust.js photo-text.js photo-text-editor.js background-engine.js background-scene.js background-editor.js background-worker.js app.js inventory-hub.js review.js phone-photos.js phone-assist.js pair.js bootstrap.js public-config.js sw.js; do
  node --check "$source_file"
done

for test_file in tests/*.cjs; do
  node "$test_file"
done
