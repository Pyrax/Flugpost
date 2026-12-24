# Films the way back and forth, with the movement that a normal phone shows.
B=2252; T=2270; F=2084; [ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" = 30 ] && B=2175 && T=2200 && F=2060
for s in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $s 1; done
node site.mjs > /tmp/out/site.txt 2>&1 &
film() { adb shell screenrecord --bit-rate 12000000 --size 540x1200 --time-limit $2 /sdcard/$1.mp4 & sleep 1.5; }
cut() { wait %$(jobs -l | grep screenrecord | tail -1 | sed 's/^\[\([0-9]*\)\].*/\1/') 2>/dev/null; sleep 1; timeout 30 adb pull /sdcard/$1.mp4 /tmp/out/$1.mp4 > /dev/null; }
back() { adb shell input keyevent 4; }
fit() { if adb shell dumpsys input_method | grep -q 'mInputShown=true'; then timeout 15 adb shell input keyevent 4; sleep 1; fi; }
open() { timeout 10 adb shell am force-stop $APP; timeout 40 adb shell am start -W -n $APP/.MainActivity > /dev/null; }
show altitude light a1 11
film r1 13; tap 500 1200; sleep 3; back; sleep 2.5; tap 324 $T; sleep 2; tap 500 900; sleep 2; back; cut r1
show airship dark d1 11
film r2 15; tap 525 790; sleep 3; back; sleep 3; tap 289 1864; sleep 3.5; back; cut r2
show airship light d2 11
film r3 9; tap 289 1864; sleep 3; snap d3 0; back; cut r3
show night-market dark c1 11
film r4 8; tap 525 790; sleep 3; back; cut r4
show station light e1 11
film r5 8; tap 525 790; sleep 3; back; cut r5
show archive dark f1 11
film r6 8; tap 525 790; sleep 3; back; cut r6
timeout 20 adb shell pm clear $APP; open; sleep 10
tap 525 $F; sleep 2; timeout 15 adb shell input text 'http://10.0.2.2:8082/'; sleep 1
timeout 15 adb shell input keyevent 66; sleep 4; fit; tap 541 $B; sleep 2; tap 541 $B; snap h7 5
film r7 20; echo "--- opens" >> /tmp/out/site.txt; tap 541 1470; sleep 3; snap h8 0; echo "--- pulls a little" >> /tmp/out/site.txt; swipe 500 1700 500 1560 400; sleep 1; echo "--- pulls" >> /tmp/out/site.txt; swipe 500 1800 500 1300 900; sleep 3; snap h9 0; echo "--- scrolls" >> /tmp/out/site.txt; swipe 500 1800 500 900 400; sleep 2; echo "--- scrolls on" >> /tmp/out/site.txt; swipe 500 1800 500 600 300; sleep 1; swipe 500 1800 500 600 300; cut r7; snap i1 0
back; snap i2 2
