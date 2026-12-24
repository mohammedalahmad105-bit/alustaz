#!/bin/sh
cd "$(dirname "$0")" && ALUSTAZ_OPEN=1 exec node --no-warnings server/index.js
