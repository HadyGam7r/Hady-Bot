#!/usr/bin/env bash
set -e

echo "🚀 Installing Hady BOT..."

if command -v pkg >/dev/null 2>&1; then
  pkg update -y && pkg install -y nodejs ffmpeg git
elif command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -y && sudo apt-get install -y nodejs npm ffmpeg git
fi

npm install
echo "✅ Installation complete! Starting Hady BOT..."
npm start
