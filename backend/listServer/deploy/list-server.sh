#!/bin/sh
# The TV list server on this computer (Linux with systemd, or a Mac). The app's TV Lists page runs this;
# by hand it is:
#   sh ~/list-server/list-server.sh status|start|stop|restart|log|uninstall
#   sh ~/list-server/list-server.sh install [port]
# It lives in ~/list-server and nowhere else, but for the service that starts it.
: "${HOME:?}"
NAME=iptv-guru-lists
DIR="$HOME/list-server"
UNIT="/etc/systemd/system/$NAME.service"
LABEL=com.iptvguru.lists
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
MAC=$([ "$(uname -s)" = Darwin ] && echo yes)
PORT=$(cat "$DIR/port" 2>/dev/null || echo 8090)

cant() { echo "$1" >&2; exit 1; }
root() { sudo -n "$@"; }
find_node() {
  for n in "$(command -v node)" /usr/local/bin/node /opt/homebrew/bin/node "$HOME"/.nvm/versions/node/*/bin/node; do
    [ -x "$n" ] && [ "$("$n" -p 'Number(process.versions.node.split(".")[0]) >= 20')" = true ] && { echo "$n"; return; }
  done
  return 1
}
installed() { if [ "$MAC" ]; then [ -f "$PLIST" ]; else [ -f "$UNIT" ]; fi; }
running() { if [ "$MAC" ]; then launchctl list "$LABEL" 2>/dev/null | grep -q '"PID"'; else systemctl is-active -q $NAME; fi; }
# What it says about itself; it answers this only from the computer it runs on.
ask() { N=$(find_node) && "$N" -e 'fetch("http://127.0.0.1:"+process.argv[1]+"/status",{signal:AbortSignal.timeout(3000)}).then((r)=>r.ok?r.text():Promise.reject()).then(console.log).catch(()=>process.exit(1))' "$PORT"; }
# Home addresses first, Tailscale's (100.64 to 100.127) last; Docker's own are no use to a TV.
addresses() {
  if [ "$MAC" ]; then ifconfig | awk '/^[a-z]/ {i=$1} /inet / {print i, $2}'; else ip -4 -o addr show | awk '{split($4, a, "/"); print $2, a[1]}'; fi |
    awk '$1 !~ /^(lo|docker|br-|veth|virbr|bridge)/ && $2 !~ /^(127|169\.254)\./ {split($2, p, "."); t = (p[1] == 100 && p[2] >= 64 && p[2] <= 127); print t, $2}' | sort -u | cut -d' ' -f2
}
start() {
  installed || cant "It isn't installed here"
  if [ "$MAC" ]; then launchctl load -w "$PLIST" 2>/dev/null; launchctl start "$LABEL" 2>/dev/null
  else root systemctl enable -q --now $NAME || cant "It could not be started"; fi
  n=0
  while [ $n -lt 30 ]; do ask >/dev/null 2>&1 && return 0; n=$((n + 1)); sleep 0.5; done
  cant "It was started but doesn't answer: $(log 40 | grep -iE 'error|EADDRINUSE' | tail -1)"
}
stop() { # and it stays off after a restart of this computer
  if [ "$MAC" ]; then launchctl unload -w "$PLIST" 2>/dev/null; else root systemctl disable -q --now $NAME; fi
  return 0
}
log() { if [ "$MAC" ]; then tail -n "${1:-40}" "$DIR/log.txt" 2>/dev/null; else journalctl -u $NAME -n "${1:-40}" --no-pager -o short-iso 2>/dev/null || root journalctl -u $NAME -n "${1:-40}" --no-pager -o short-iso; fi; }

install() {
  NODE=$(find_node) || cant "It needs Node.js 20 or newer, and there is none on that computer"
  [ -f "$DIR/list-server.js" ] || cant "The program is missing from $DIR"
  mkdir -p "$DIR/data"; chmod 700 "$DIR/data"
  PORT="${1:-$PORT}"; echo "$PORT" > "$DIR/port"
  if [ "$MAC" ]; then
    mkdir -p "$HOME/Library/LaunchAgents"
    launchctl unload "$PLIST" 2>/dev/null
    cat > "$PLIST" <<END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>$NODE</string><string>--max-old-space-size=300</string><string>$DIR/list-server.js</string></array>
<key>EnvironmentVariables</key><dict><key>LIST_DATA</key><string>$DIR/data</string><key>LIST_PORT</key><string>$PORT</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>Nice</key><integer>10</integer>
<key>StandardOutPath</key><string>$DIR/log.txt</string><key>StandardErrorPath</key><string>$DIR/log.txt</string>
</dict></plist>
END
  else
    command -v systemctl >/dev/null || cant "That computer doesn't use systemd, so it can't be started there by itself"
    root true 2>/dev/null || cant "That user can't use sudo without a password, which installing needs"
    root tee "$UNIT" >/dev/null <<END
[Unit]
Description=IPTV Guru channel lists for TVs
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$DIR
Environment=LIST_DATA=$DIR/data LIST_PORT=$PORT NODE_NO_WARNINGS=1
ExecStart=$NODE --max-old-space-size=300 $DIR/list-server.js
Restart=always
RestartSec=5
# Everything else on this computer comes first.
Nice=10
CPUQuota=100%
MemoryMax=500M
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$DIR/data

[Install]
WantedBy=multi-user.target
END
    root systemctl daemon-reload
    root systemctl stop $NAME 2>/dev/null
  fi
  start
}

uninstall() {
  if installed; then
    stop
    if [ "$MAC" ]; then rm -f "$PLIST"; else root rm -f "$UNIT" || cant "The service could not be removed"; root systemctl daemon-reload; fi
  fi
  rm -rf "$DIR" # the logins it was sent are in here
  echo "Removed"
}

case "${1:-}" in
  install) install "${2:-}" ;;
  start) start ;;
  stop) stop ;;
  restart) if [ "$MAC" ]; then stop; else root systemctl stop $NAME; fi; start ;;
  log) log "${2:-40}" ;;
  uninstall) uninstall ;;
  addresses) addresses ;;
  status)
    installed && echo installed=yes || echo installed=no
    running && echo running=yes || echo running=no
    echo "name=$(hostname)"
    [ -r /sys/class/thermal/thermal_zone0/temp ] && echo "temperature=$(($(cat /sys/class/thermal/thermal_zone0/temp) / 1000))"
    running && echo "server=$(ask 2>/dev/null)"
    exit 0 ;;
  *) sed -n '2,7p' "$0"; exit 1 ;;
esac
