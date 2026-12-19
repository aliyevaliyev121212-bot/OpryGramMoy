# Local Android test on Windows + a USB-connected phone

This is the safest first end-to-end test: keep gramsrv bound to loopback and use ADB reverse to reach it from the Android phone. Do not expose the development server to the internet.

## 1. Start the private backend

Install Docker Desktop and make sure it is running in Linux-container mode. From the OpryGram repository root, run:

```powershell
cd backend\gramsrv
.\scripts\start-docker.ps1
```

The default development setup listens on `127.0.0.1:2398`. Its fixed login code is `12345`; this is development-only and must never be enabled on a public listener.

## 2. Forward the server port to the phone

Enable USB debugging on the Android phone, connect it to the PC, then run:

```powershell
adb devices
adb reverse tcp:2398 tcp:2398
adb reverse --list
```

The Android client can now use `127.0.0.1:2398` on the phone and ADB forwards that connection to the PC's loopback server.

## 3. Apply the local client settings

From the OpryGram repository root:

```powershell
.\scripts\configure-android-dev.ps1
```

By default, this sets the client bootstrap address to `127.0.0.1:2398`, the Android package to `com.oprygram.messenger`, and the debug suffix to `.debug`. It uses API ID `4` so the pinned gramsrv server recognizes the client as Android; the server's current `auth.sendCode` path records the API ID and does not validate the app hash. The local hash marker is not a production credential.

Before building, create a Firebase project and register an Android app with package `com.oprygram.messenger.debug`. Replace `android/gramsrv-telegram/TMessagesProj_App/google-services.json` with the configuration downloaded for that app. The checked-in file belongs to the upstream Telegram app and will not match OpryGram's package.

You can override the local endpoint or app metadata with environment variables before running the script. These edits are made inside the checked-out submodule only and are not committed automatically.

## 4. Build a debug APK

```powershell
cd android\gramsrv-telegram
.\gradlew.bat :TMessagesProj_App:assembleAfatDebug
```

Install the generated debug APK from the Gradle output folder. Keep this as a private development build only.

## 5. Test login and messaging

Use the development login code `12345` only while the server remains loopback-only. Test registration, login, sending/receiving messages, reconnecting, and media before adding custom features.

## Important limits

- This is a local development workflow, not public hosting.
- A public/LAN deployment requires a real client-reachable IP, matching advertised DC settings, HTTPS for public web links, and a configured OTP delivery provider. The fixed development code is rejected for non-loopback listeners.
- The Android submodule still contains upstream Firebase, OAuth, billing, update, and branding configuration. Do not publish or distribute the debug APK as a finished OpryGram release.
- Never upload signing keystores, server private keys, OTP secrets, or environment files to GitHub.
