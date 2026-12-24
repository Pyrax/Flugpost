# The app that people have, with data of its time, and the new one installed over it, as a person would do it.
NEW=apps/phone/android/app/build/outputs/apk/release/app-release.apk
curl -sL -o /tmp/before.apk https://github.com/Pyrax/Flugpost/raw/android-lab-out-30/flugpost.apk; ls -la /tmp/before.apk >> /tmp/out/abi.txt
start() { timeout 40 adb shell am start -W -n $APP/.MainActivity > /dev/null; sleep ${1:-12}; }
own() { OWNER=$(adb shell stat -c %u /data/data/$APP | tr -d '\r'); }
adb uninstall $APP; echo "before:" >> /tmp/out/abi.txt; adb install /tmp/before.apk >> /tmp/out/abi.txt 2>&1; start; own
timeout 20 adb shell am force-stop $APP
adb shell rm -f $DB/flugpost.db-wal $DB/flugpost.db-shm; adb push old.db $DB/flugpost.db > /dev/null; adb shell chown $OWNER:$OWNER $DB/flugpost.db; adb shell restorecon -R $DB
start; timeout 20 adb exec-out screencap -p > /tmp/out/u1.png
echo "over it:" >> /tmp/out/abi.txt; adb install -r $NEW >> /tmp/out/abi.txt 2>&1; start; timeout 20 adb exec-out screencap -p > /tmp/out/u2.png
timeout 15 adb shell input tap 324 2200; sleep 4; timeout 20 adb exec-out screencap -p > /tmp/out/u3.png
timeout 20 adb shell am force-stop $APP; for e in '' -wal -shm; do adb pull $DB/flugpost.db$e /tmp/out/after.db$e; done
adb uninstall $APP; adb install $NEW > /dev/null; start 14; own
