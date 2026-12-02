#!/usr/bin/env bash
set -e

echo "🚀 جاري تثبيت Hady BOT..."

# تثبيت المتطلبات على Termux أو Ubuntu/Debian
if command -v pkg >/dev/null 2>&1; then
  pkg update -y && pkg install -y nodejs ffmpeg git
elif command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -y && sudo apt-get install -y nodejs npm ffmpeg git
fi

npm install
echo "✅ التثبيت خلص! جاري تشغيل البوت..."
npm start
