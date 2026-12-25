# Does the job that looks for news stay registered? $1: with or without a stop right before the first start.
APP=io.github.pyrax.flugpost
sh() { adb shell "$@" 2>&1 | tr -d '\r'; }
state() { sh cmd jobscheduler get-job-state $APP 1 | cut -c1-60; }
watch() { last=; for i in $(seq "$1"); do now=$(state); [ "$now" = "$last" ] || echo "$(date +%T) $now"; last=$now; sleep 1; done; }
story() { echo "--- $1"; sh dumpsys jobscheduler | grep -iE "flugpost" | cut -c1-260 | tail -n 40; }
adb root > /dev/null; sleep 3; adb wait-for-device
adb install -r build/flugpost.apk
[ "$1" = stop ] && sh am force-stop $APP
date +%T; sh am start -W -n $APP/.MainActivity | grep TotalTime
watch 60
story "after the start"
sh input keyevent 3; sleep 3; sh am kill $APP; echo "killed: $(sh pidof $APP)"
watch 60
story "after it was closed"
sh "settings put global auto_time 0; date @$(( $(date +%s) + 13 * 3600 ))"
watch 20
story "after the clock was moved"
sh "date @$(date +%s); settings put global auto_time 1"
sh cmd jobscheduler run -f $APP 1
watch 20
story "after a round"
adb logcat -d | grep -iE "JobScheduler|JobStore|PACKAGE_RESTARTED|force stopping|flugpost.*job" | tail -n 60 | cut -c1-240
