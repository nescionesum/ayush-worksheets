#!/usr/bin/env bash
# Downloads the two files that are too big for git, and checks that they are
# exactly the expected ones. Run once before building.
set -euo pipefail
cd "$(dirname "$0")"
BASE=https://github.com/k2-fsa/sherpa-onnx/releases/download
get() { # url, destination, sha256
  if [ ! -f "$2" ] || ! echo "$3  $2" | sha256sum -c --quiet 2>/dev/null; then
    mkdir -p "$(dirname "$2")"
    curl -fsSL --retry 3 -o "$2" "$1"
  fi
  echo "$3  $2" | sha256sum -c
}
# Speech engine (sherpa-onnx, Apache 2.0). Same version as ParakeetBoard.
get "$BASE/v1.13.4/sherpa-onnx-1.13.4.aar" app/libs/sherpa-onnx-1.13.4.aar \
  03f9c4df965f21c71269365a7951a7f23b5696fddd093fa318c80d65550ab780
# Speech or silence detector (Silero VAD, MIT).
get "$BASE/asr-models/silero_vad.onnx" app/src/main/assets/silero_vad.onnx \
  9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6
