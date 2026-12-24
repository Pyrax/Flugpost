APP=io.github.pyrax.flugpost
DB=/data/data/$APP/databases
adb root; sleep 3; adb wait-for-device
adb shell getprop ro.product.cpu.abilist > /tmp/out/abi.txt; adb install -r apps/phone/android/app/build/outputs/apk/release/app-release.apk >> /tmp/out/abi.txt 2>&1
adb shell settings put global hide_error_dialogs 1; adb shell settings put system screen_off_timeout 1800000
adb logcat -c
for p in com.google.android.googlequicksearchbox com.android.chrome com.google.android.apps.photos com.google.android.youtube com.google.android.gm com.google.android.apps.messaging com.google.android.apps.maps; do timeout 10 adb shell pm disable-user --user 0 $p; done
adb shell am force-stop com.google.android.apps.nexuslauncher
(adb logcat | grep --line-buffered -iE 'lynx|flugpost|AndroidRuntime|FATAL|console|lowmemory|ANR' | grep --line-buffered -v 'PackageManager\|BackupManager\|MethodInvoker\|lynx_jsi_module' > /tmp/out/log.txt) &
timeout 40 adb shell am start -W -n $APP/.MainActivity
sleep 14
timeout 20 adb exec-out screencap -p > /tmp/out/0.png
OWNER=$(adb shell stat -c %u /data/data/$APP | tr -d '\r')
show() { # theme mode name
  timeout 20 adb shell am force-stop $APP; timeout 10 adb shell am force-stop com.google.android.apps.nexuslauncher; echo "$3 $(date +%T)" >> /tmp/out/steps.txt
  node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('/tmp/seed.db');for(const [k,v] of [['theme','$1'],['mode','$2']])d.prepare(\"INSERT INTO settings (user_id,key,value,updated_at) VALUES ('local',?,?,1) ON CONFLICT (user_id,key) DO UPDATE SET value=excluded.value\").run(k,JSON.stringify(v));d.close()"
  adb shell rm -f $DB/flugpost.db-wal $DB/flugpost.db-shm
  timeout 30 adb push /tmp/seed.db $DB/flugpost.db > /dev/null
  adb shell chown $OWNER:$OWNER $DB/flugpost.db; adb shell restorecon -R $DB
  timeout 40 adb shell am start -W -n $APP/.MainActivity | grep -i total
  sleep ${4:-9}
  timeout 20 adb exec-out screencap -p > /tmp/out/$3.png
}
export APP DB OWNER
snap() { sleep ${2:-2}; timeout 20 adb exec-out screencap -p > /tmp/out/$1.png; echo "$1 $(date +%T) $(timeout 5 adb shell echo ok || echo stuck) $(pgrep -fc qemu-system)" >> /tmp/out/steps.txt; }
tap() { timeout 15 adb shell input tap $1 $2; }
swipe() { timeout 15 adb shell input swipe "$@"; }
[ -z "$SKIP_UPGRADE" ] && [ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" = 30 ] && source apps/phone/upgrade.sh
if [ -n "$LAB_ONLY" ]; then source apps/phone/$LAB_ONLY.sh; else source apps/phone/first.sh; source apps/phone/tour.sh; fi
true
