# FastADB

FastADB is a Windows desktop utility for checking ADB connectivity, reading the connected Android model, and sending explicit reboot commands.

## Features

- Detects connected devices and displays the model reported by Android Debug Bridge.
- Shows when a phone still needs USB debugging authorization.
- Reboots an authorized device to Android, recovery, or bootloader after confirmation.
- Offers a firmware download flow: connect a device to fill the model, paste a direct HTTPS package link, and choose where to save it.
- Includes a custom app icon and an NSIS installer that lets the user choose the installation folder.
- Downloads the official Google Android Platform Tools on first scan if `adb` is not already available in `PATH`.

The app downloads firmware files only. It does not install, flash, unlock, or modify a device. Firmware availability depends on the exact model and region/CSC; the app does not query Samsung's private firmware service or ask for an IMEI.

## Samsung USB driver

On Windows, Samsung's USB driver may be needed for ADB to see a Samsung phone. Install it from [Samsung Developer](https://developer.samsung.com/android-usb-driver), then reconnect the device and approve the USB debugging prompt on the phone. The available reboot modes depend on the device model.

For Samsung software updates and device support, see [Samsung Smart Switch](https://www.samsung.com/us/support/owners/app/smart-switch).

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm start
```

On Windows, the first device scan downloads Google's Android Platform Tools into the app's user data folder if `adb` is not already installed. The firmware downloader accepts direct HTTPS links and saves the file through a Windows save dialog.

## Build the Windows installer

Run this on Windows:

```sh
npm install
npm run dist:win
```

The installer is created in `dist/` as `FastADB-1.0.0-Setup.exe`. It includes a custom icon, Start menu and desktop shortcuts, and a directory selection step.

## Tests

```sh
npm test
```
