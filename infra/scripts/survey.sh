#!/usr/bin/env bash
# Read-only VPS survey for the WhatsApp Campaign CRM deployment decision.
# Changes nothing. Installs nothing. Safe to run on a live production server.
echo "===== HOST ====="
hostnamectl 2>/dev/null | sed -n '1,6p' || uname -a
echo; echo "===== CPU / RAM ====="
nproc 2>/dev/null | sed 's/^/vCPU: /'
free -h 2>/dev/null | head -3
echo; echo "===== DISK ====="
df -h / /var 2>/dev/null | grep -v tmpfs
echo; echo "===== SWAP ====="
swapon --show 2>/dev/null || echo "(no swap)"
echo; echo "===== DOCKER ====="
docker --version 2>/dev/null || echo "docker: NOT INSTALLED"
docker compose version 2>/dev/null || echo "compose plugin: NOT INSTALLED"
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}' 2>/dev/null | head -20
echo; echo "===== PORTS IN USE (80/443/3000/3001/5432/7000/27017) ====="
(ss -lntp 2>/dev/null || netstat -lntp 2>/dev/null) | grep -E ':(80|443|3000|3001|5432|7000|27017)\b' || echo "(none of those ports are listening)"
echo; echo "===== WEB SERVERS ====="
for s in nginx apache2 httpd caddy; do systemctl is-active "$s" 2>/dev/null | sed "s/^/$s: /"; done
echo; echo "===== APP PROCESSES ====="
ps -eo comm,pcpu,pmem --sort=-pmem 2>/dev/null | grep -Ei 'node|pm2|mongod|postgres|python|java' | head -10 || echo "(none)"
pm2 list 2>/dev/null | head -15
echo; echo "===== EXISTING APP DIRECTORIES ====="
ls -la /opt /var/www /home 2>/dev/null | head -30
echo; echo "===== FIREWALL ====="
ufw status 2>/dev/null | head -5 || iptables -S 2>/dev/null | head -5 || echo "(none detected)"
echo; echo "===== OUTBOUND CONNECTIVITY ====="
curl -sS -o /dev/null -w "graph.facebook.com: %{http_code}\n" --max-time 8 https://graph.facebook.com/v21.0/ 2>&1 | tail -1
echo; echo "===== SURVEY COMPLETE ====="
