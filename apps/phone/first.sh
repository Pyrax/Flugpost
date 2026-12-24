# The first start of a new phone, as a person does it, with feeds that come over the network.
fit() { if adb shell dumpsys input_method | grep -q 'mInputShown=true'; then timeout 15 adb shell input keyevent 4; sleep 1; fi; }
open() { timeout 10 adb shell am force-stop $APP; timeout 40 adb shell am start -W -n $APP/.MainActivity > /dev/null; }
B=2252; F=2084; S=368; [ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" = 30 ] && B=2175 && F=2060 && S=294
node site.mjs > /tmp/out/site.txt 2>&1 &
adb shell setprop persist.sys.timezone Europe/Berlin; date >> /tmp/out/steps.txt
snap h0
tap 541 $B; snap h1; tap 541 $B; snap h2
open; snap h3 9
timeout 20 adb shell pm clear $APP; open; sleep 10
tap 525 $F; sleep 2; timeout 15 adb shell input text 'http://10.0.2.2:8081/'; snap h4
timeout 15 adb shell input keyevent 66; sleep 4; fit; snap h5
tap 541 $B; snap h6; tap 541 $B; snap h7 5
tap 541 1470; snap h8 6
timeout 15 adb shell input keyevent 4; sleep 1
timeout 20 adb shell "am start -a android.intent.action.SEND -t text/plain -n $APP/.MainActivity --es android.intent.extra.TEXT 'http://10.0.2.2:8082/'" > /dev/null; snap h9 6
open; snap i1 9
tap 324 2270; snap i2 4
tap 534 $S; snap i3 3; swipe 500 1700 500 900 300; snap i4 1; tap 153 $S; snap i5 3
