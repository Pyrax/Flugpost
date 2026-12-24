C=1837; Y=1347; I=980; N=1104; [ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" = 30 ] && C=1775 && Y=1285 && I=912 && N=1036
snap() { sleep ${2:-2}; timeout 20 adb exec-out screencap -p > /tmp/out/$1.png; echo "$1 $(date +%T) $(timeout 5 adb shell echo ok || echo stuck) $(pgrep -fc qemu-system)" >> /tmp/out/steps.txt; }
tap() { timeout 15 adb shell input tap $1 $2; }
swipe() { timeout 15 adb shell input swipe "$@"; }
altitude() {
show altitude light a1
swipe 500 1800 500 700 300; snap a2
tap 500 1200; snap a3 6
swipe 500 1800 500 700 300; snap a4
timeout 15 adb shell input keyevent BACK; snap a5
tap 324 2270; snap b1 5
swipe 800 700 300 700 250; snap b2 1
tap 972 2270; snap b5 4
}
night() {
show night-market dark c1
tap 1003 160; snap c2 3
tap 400 420; snap c3
timeout 15 adb shell input keyevent BACK; sleep 1; tap 400 $Y; snap c7 3
timeout 15 adb shell input keyevent BACK; sleep 1; tap 400 $I; sleep 3; tap 278 $N; snap c8 3; swipe 500 1900 500 500 200; sleep 1; swipe 500 1900 500 500 200; sleep 2; tap 500 $C; snap c9 3; timeout 15 adb shell input keyevent BACK; sleep 1; timeout 15 adb shell input keyevent BACK
timeout 15 adb shell input keyevent BACK; sleep 1; timeout 15 adb shell input keyevent BACK; snap c4
tap 770 160; snap c5 3
timeout 15 adb shell input text linux; snap c6 3
}
airship() {
show airship light d1
swipe 500 1500 500 900 600; snap d2
}
station() {
show station dark e1
swipe 540 700 700 850 400; snap e2
}
archive() {
show archive light f1
swipe 500 1500 500 900 600; snap f2
tap 500 1500; snap f3 6
}
connect() {
timeout 20 adb shell "am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'flugpost://connect?url=https%3A%2F%2Fnews.example%2F&key=abcdefghij'"; snap g1 4
}
case $(adb shell getprop ro.build.version.sdk | tr -d '\r') in
  35) station; archive; airship; altitude; night; connect;;
  *) altitude; night; airship; station; archive; connect;;
esac
timeout 10 adb shell cat /proc/meminfo | head -5 >> /tmp/out/steps.txt
free -m >> /tmp/out/steps.txt; sudo dmesg | tail -15 >> /tmp/out/steps.txt
