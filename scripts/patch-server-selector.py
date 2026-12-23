#!/usr/bin/env python3
"""Add runtime server selector (host:port) and DNS hostname support to android/gramsrv-telegram.

Safe to re-run (idempotent). Does not commit inside the submodule.
"""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLIENT = Path(os.environ.get("OPRYGRAM_CLIENT_DIR", str(ROOT / "android" / "gramsrv-telegram")))

DEFAULT_HOST = os.environ.get("OPRYGRAM_BOOTSTRAP_HOST", "").strip() or "127.0.0.1"
DEFAULT_PORT = os.environ.get("OPRYGRAM_BOOTSTRAP_PORT", "").strip() or "2398"

SERVER_CONFIG_JAVA = f'''package com.focusgram.ui;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.text.InputType;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.telegram.messenger.AndroidUtilities;
import org.telegram.messenger.ApplicationLoader;
import org.telegram.messenger.UserConfig;
import org.telegram.tgnet.ConnectionsManager;
import org.telegram.ui.ActionBar.AlertDialog;
import org.telegram.ui.ActionBar.Theme;

/**
 * Stores and applies a user-editable FocusGram MTProto server endpoint (host:port)
 * so APK users can switch servers without rebuilding the application.
 */
public final class FocusGramServerConfig {{
    private static final String PREFS = "focusgram_server";
    private static final String KEY_HOST = "host";
    private static final String KEY_PORT = "port";
    private static final String DEFAULT_HOST = "{DEFAULT_HOST}";
    private static final int DEFAULT_PORT = {DEFAULT_PORT};

    private FocusGramServerConfig() {{}}

    private static SharedPreferences prefs(Context context) {{
        Context app = context != null ? context.getApplicationContext() : ApplicationLoader.applicationContext;
        return app.getSharedPreferences(PREFS, Activity.MODE_PRIVATE);
    }}

    public static String getHost(Context context) {{
        String saved = prefs(context).getString(KEY_HOST, "");
        return TextUtils.isEmpty(saved) ? DEFAULT_HOST : saved;
    }}

    public static int getPort(Context context) {{
        int saved = prefs(context).getInt(KEY_PORT, 0);
        return saved > 0 && saved <= 65535 ? saved : DEFAULT_PORT;
    }}

    public static String getDisplayAddress(Context context) {{
        return getHost(context) + ":" + getPort(context);
    }}

    public static boolean hasOverride(Context context) {{
        SharedPreferences sp = prefs(context);
        return !TextUtils.isEmpty(sp.getString(KEY_HOST, "")) && sp.getInt(KEY_PORT, 0) > 0;
    }}

    public static void applySavedServer(ConnectionsManager manager) {{
        if (manager == null) return;
        Context app = ApplicationLoader.applicationContext;
        if (app == null || !hasOverride(app)) return;
        manager.applyDatacenterAddress(2, getHost(app), getPort(app));
    }}

    public static void applyToAllAccounts(Context context) {{
        String host = getHost(context);
        int port = getPort(context);
        for (int a = 0; a < UserConfig.MAX_ACCOUNT_COUNT; a++) {{
            ConnectionsManager.getInstance(a).applyDatacenterAddress(2, host, port);
        }}
    }}

    public static String saveAndApply(Context context, String rawInput) {{
        String cleaned = rawInput == null ? "" : rawInput.trim();
        cleaned = cleaned.replaceFirst("^(?i)(https?|tcp)://", "");
        int slashIdx = cleaned.indexOf('/');
        if (slashIdx >= 0) {{
            cleaned = cleaned.substring(0, slashIdx);
        }}
        cleaned = cleaned.trim();
        if (TextUtils.isEmpty(cleaned) || cleaned.contains(" ")) {{
            return "Введите адрес вида host:port";
        }}

        String host = cleaned;
        int port = 2398;
        int colonIdx = cleaned.lastIndexOf(':');
        if (colonIdx > 0) {{
            host = cleaned.substring(0, colonIdx).trim();
            String portStr = cleaned.substring(colonIdx + 1).trim();
            try {{
                port = Integer.parseInt(portStr);
            }} catch (NumberFormatException e) {{
                return "Неверный порт: " + portStr;
            }}
        }}
        if (TextUtils.isEmpty(host) || port < 1 || port > 65535) {{
            return "Порт должен быть от 1 до 65535";
        }}

        prefs(context).edit()
            .putString(KEY_HOST, host)
            .putInt(KEY_PORT, port)
            .apply();
        applyToAllAccounts(context);
        return null;
    }}

    public static void resetToDefault(Context context) {{
        prefs(context).edit().remove(KEY_HOST).remove(KEY_PORT).apply();
        applyToAllAccounts(context);
    }}

    public static void showServerDialog(Context context, Runnable onUpdated) {{
        LinearLayout container = new LinearLayout(context);
        container.setOrientation(LinearLayout.VERTICAL);
        int pad = AndroidUtilities.dp(20);
        container.setPadding(pad, AndroidUtilities.dp(8), pad, 0);

        final EditText input = new EditText(context);
        input.setText(getDisplayAddress(context));
        input.setHint("host:port (например, host.link:39483)");
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 15);
        input.setTextColor(Theme.getColor(Theme.key_dialogTextBlack));
        input.setHintTextColor(Theme.getColor(Theme.key_dialogTextHint));
        input.setSelection(input.getText().length());
        container.addView(input);

        AlertDialog.Builder builder = new AlertDialog.Builder(context);
        builder.setTitle("Сервер FocusGram");
        builder.setMessage("Введите host:port вашего сервера.\\nТекущий: " + getDisplayAddress(context));
        builder.setView(container);
        builder.setPositiveButton("Подключить", (dialog, which) -> {{
            String err = saveAndApply(context, input.getText().toString());
            if (err != null) {{
                Toast.makeText(context, err, Toast.LENGTH_SHORT).show();
                return;
            }}
            Toast.makeText(context, "Сервер: " + getDisplayAddress(context), Toast.LENGTH_SHORT).show();
            if (onUpdated != null) onUpdated.run();
            dialog.dismiss();
        }});
        builder.setNeutralButton("Сброс", (dialog, which) -> {{
            resetToDefault(context);
            Toast.makeText(context, "Сброшено: " + getDisplayAddress(context), Toast.LENGTH_SHORT).show();
            if (onUpdated != null) onUpdated.run();
            dialog.dismiss();
        }});
        builder.setNegativeButton("Отмена", null);
        builder.show();
    }}

    public static TextView createServerButton(Context context, boolean compact) {{
        final TextView btn = new TextView(context);
        btn.setGravity(Gravity.CENTER);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 13);
        btn.setTypeface(AndroidUtilities.bold());
        btn.setSingleLine(true);
        int hPad = AndroidUtilities.dp(12);
        int vPad = AndroidUtilities.dp(6);
        btn.setPadding(hPad, vPad, hPad, vPad);
        btn.setTextColor(Theme.getColor(Theme.key_windowBackgroundWhiteBlueText4));
        btn.setBackground(Theme.createSimpleSelectorRoundRectDrawable(
            AndroidUtilities.dp(14),
            Color.argb(24, 51, 144, 236),
            Color.argb(48, 51, 144, 236)
        ));
        Runnable refresh = () -> btn.setText(compact ? "Сервер" : "Сервер: " + getHost(context));
        refresh.run();
        btn.setOnClickListener(v -> showServerDialog(context, refresh));
        return btn;
    }}
}}
'''


def patch_file(path: Path, anchor: str, replacement: str, marker: str, label: str) -> None:
    if not path.is_file():
        print(f"Skipping {label}: missing {path}")
        return
    text = path.read_text(encoding="utf-8")
    if marker in text:
        print(f"Already patched {label}.")
        return
    if anchor not in text:
        raise SystemExit(f"Could not find anchor for {label} in {path}")
    updated = text.replace(anchor, replacement, 1)
    path.write_text(updated, encoding="utf-8")
    print(f"Patched {label}.")


def main() -> None:
    src_main = CLIENT / "TMessagesProj" / "src" / "main"
    if not src_main.is_dir():
        raise SystemExit(f"Android client source missing at {CLIENT}")

    java_dst = src_main / "java" / "com" / "focusgram" / "ui"
    java_dst.mkdir(parents=True, exist_ok=True)
    (java_dst / "FocusGramServerConfig.java").write_text(SERVER_CONFIG_JAVA, encoding="utf-8")
    print(f"Wrote FocusGramServerConfig.java (default {DEFAULT_HOST}:{DEFAULT_PORT}).")

    tgnet_dir = CLIENT / "TMessagesProj" / "jni" / "tgnet"
    patch_file(
        tgnet_dir / "ConnectionsManager.h",
        "    std::vector<uint32_t> unknownDatacenterIds;",
        "    std::string customDcHost = \"\";\n    uint32_t customDcPort = 0;\n    std::vector<uint32_t> unknownDatacenterIds;",
        "customDcHost",
        "ConnectionsManager.h customDc fields",
    )

    patch_file(
        tgnet_dir / "ConnectionsManager.cpp",
        """void ConnectionsManager::applyDatacenterAddress(uint32_t datacenterId, std::string ipAddress, uint32_t port) {
    scheduleTask([&, datacenterId, ipAddress, port] {
        Datacenter *datacenter = getDatacenterWithId(datacenterId);
        if (datacenter != nullptr) {
            std::vector<TcpAddress> addresses;
            addresses.emplace_back(ipAddress, port, 0, "");
            datacenter->suspendConnections(true);
            datacenter->replaceAddresses(addresses, 0);
            datacenter->resetAddressAndPortNum();
            saveConfig();
            if (datacenter->isHandshakingAny()) {
                datacenter->beginHandshake(HandshakeTypeCurrent, true);
            }
            updateDcSettings(datacenterId, false, false);
        }
    });
}""",
        """void ConnectionsManager::applyDatacenterAddress(uint32_t datacenterId, std::string ipAddress, uint32_t port) {
    scheduleTask([&, datacenterId, ipAddress, port] {
        if (datacenterId == 2 && !ipAddress.empty() && port > 0) {
            customDcHost = ipAddress;
            customDcPort = port;
        }
        Datacenter *datacenter = getDatacenterWithId(datacenterId);
        if (datacenter != nullptr) {
            std::vector<TcpAddress> addresses;
            addresses.emplace_back(ipAddress, port, TcpAddressFlagStatic, "");
            datacenter->suspendConnections(true);
            datacenter->replaceAddresses(addresses, 0);
            datacenter->resetAddressAndPortNum();
            saveConfig();
            if (datacenter->isHandshakingAny()) {
                datacenter->beginHandshake(HandshakeTypeCurrent, true);
            }
            updateDcSettings(datacenterId, false, false);
        }
    });
}""",
        "customDcHost = ipAddress;",
        "ConnectionsManager.cpp applyDatacenterAddress",
    )

    patch_file(
        tgnet_dir / "ConnectionsManager.cpp",
        """                    datacenter->replaceAddresses(info->addressesIpv4, info->isCdn ? 8 : 0);
                    datacenter->replaceAddresses(info->addressesIpv6, info->isCdn ? 9 : 1);
                    datacenter->replaceAddresses(info->addressesIpv4Download, info->isCdn ? 10 : 2);
                    datacenter->replaceAddresses(info->addressesIpv6Download, info->isCdn ? 11 : 3);""",
        """                    if (iter.first == 2 && !customDcHost.empty() && customDcPort > 0) {
                        std::vector<TcpAddress> customAddresses;
                        customAddresses.emplace_back(customDcHost, customDcPort, TcpAddressFlagStatic, "");
                        datacenter->replaceAddresses(customAddresses, 0);
                    } else {
                        datacenter->replaceAddresses(info->addressesIpv4, info->isCdn ? 8 : 0);
                        datacenter->replaceAddresses(info->addressesIpv6, info->isCdn ? 9 : 1);
                        datacenter->replaceAddresses(info->addressesIpv4Download, info->isCdn ? 10 : 2);
                        datacenter->replaceAddresses(info->addressesIpv6Download, info->isCdn ? 11 : 3);
                    }""",
        "!customDcHost.empty() && customDcPort > 0",
        "ConnectionsManager.cpp preserve customDcHost on config update",
    )

    patch_file(
        tgnet_dir / "ConnectionSocket.cpp",
        """    } else {
        proxyAuthState = 0;
        if ((socketFd = socket(ipv6 ? AF_INET6 : AF_INET, SOCK_STREAM, 0)) < 0) {
            if (LOGS_ENABLED) DEBUG_E("connection(%p) can't create socket", this);
            closeSocket(1, -1);
            return;
        }
        if (ipv6) {
            socketAddress6.sin6_family = AF_INET6;
            socketAddress6.sin6_port = htons(port);
            if (inet_pton(AF_INET6, address.c_str(), &socketAddress6.sin6_addr.s6_addr) != 1) {
                if (LOGS_ENABLED) DEBUG_E("connection(%p) bad ipv6 %s", this, address.c_str());
                closeSocket(1, -1);
                return;
            }
        } else {
            socketAddress.sin_family = AF_INET;
            socketAddress.sin_port = htons(port);
            if (inet_pton(AF_INET, address.c_str(), &socketAddress.sin_addr.s_addr) != 1) {
                if (LOGS_ENABLED) DEBUG_E("connection(%p) bad ipv4 %s", this, address.c_str());
                closeSocket(1, -1);
                return;
            }
        }
        uint32_t tempBuffLength;
        if (secret.size() > 17 && secret[0] == '\\xee') {
            proxyAuthState = 10;
            currentSecret = secret.substr(1, 16);
            currentSecretDomain = secret.substr(17);
            tempBuffLength = 65 * 1024;
        } else {
            proxyAuthState = 0;
            tempBuffLength = 0;
        }
        if (tempBuffLength > 0) {
            if (tempBuffer == nullptr || tempBuffer->length < tempBuffLength) {
                if (tempBuffer != nullptr) {
                    delete tempBuffer;
                }
                tempBuffer = new ByteArray(tempBuffLength);
            }
        }
    }""",
        """    } else {
        proxyAuthState = 0;
        if ((socketFd = socket(ipv6 ? AF_INET6 : AF_INET, SOCK_STREAM, 0)) < 0) {
            if (LOGS_ENABLED) DEBUG_E("connection(%p) can't create socket", this);
            closeSocket(1, -1);
            return;
        }
        uint32_t tempBuffLength;
        if (secret.size() > 17 && secret[0] == '\\xee') {
            proxyAuthState = 10;
            currentSecret = secret.substr(1, 16);
            currentSecretDomain = secret.substr(17);
            tempBuffLength = 65 * 1024;
        } else {
            proxyAuthState = 0;
            tempBuffLength = 0;
        }
        if (tempBuffLength > 0) {
            if (tempBuffer == nullptr || tempBuffer->length < tempBuffLength) {
                if (tempBuffer != nullptr) {
                    delete tempBuffer;
                }
                tempBuffer = new ByteArray(tempBuffLength);
            }
        }
        if (ipv6) {
            socketAddress6.sin6_family = AF_INET6;
            socketAddress6.sin6_port = htons(port);
            if (inet_pton(AF_INET6, address.c_str(), &socketAddress6.sin6_addr.s6_addr) != 1) {
                if (LOGS_ENABLED) DEBUG_E("connection(%p) bad ipv6 %s", this, address.c_str());
                closeSocket(1, -1);
                return;
            }
        } else {
            socketAddress.sin_family = AF_INET;
            socketAddress.sin_port = htons(port);
            if (inet_pton(AF_INET, address.c_str(), &socketAddress.sin_addr.s_addr) != 1) {
#ifdef USE_DELEGATE_HOST_RESOLVE
                waitingForHostResolve = address;
                ConnectionsManager::getInstance(instanceNum).delegate->getHostByName(address, instanceNum, this);
                return;
#else
                if (LOGS_ENABLED) DEBUG_E("connection(%p) bad ipv4 %s", this, address.c_str());
                closeSocket(1, -1);
                return;
#endif
            }
        }
    }""",
        "waitingForHostResolve = address;",
        "ConnectionSocket.cpp DNS hostname support",
    )

    patch_file(
        src_main / "java" / "org" / "telegram" / "tgnet" / "ConnectionsManager.java",
        "        native_init(currentAccount, version, layer, apiId, deviceModel, systemVersion, appVersion, langCode, systemLangCode, configPath, logPath, regId, cFingerprint, installer, packageId, timezoneOffset, userId, userPremium, enablePushConnection, ApplicationLoader.isNetworkOnline(), ApplicationLoader.getCurrentNetworkType(), SharedConfig.measureDevicePerformanceClass());\n        checkConnection();",
        "        native_init(currentAccount, version, layer, apiId, deviceModel, systemVersion, appVersion, langCode, systemLangCode, configPath, logPath, regId, cFingerprint, installer, packageId, timezoneOffset, userId, userPremium, enablePushConnection, ApplicationLoader.isNetworkOnline(), ApplicationLoader.getCurrentNetworkType(), SharedConfig.measureDevicePerformanceClass());\n        com.focusgram.ui.FocusGramServerConfig.applySavedServer(this);\n        checkConnection();",
        "FocusGramServerConfig.applySavedServer",
        "ConnectionsManager.java applySavedServer",
    )

    intro_path = src_main / "java" / "org" / "telegram" / "ui" / "IntroActivity.java"
    patch_file(
        intro_path,
        "    private TextView startMessagingButton;",
        "    private TextView startMessagingButton;\n    private TextView serverConfigButton;",
        "serverConfigButton",
        "IntroActivity.java field",
    )
    patch_file(
        intro_path,
        """                MarginLayoutParams marginLayoutParams = (MarginLayoutParams) themeFrameLayout.getLayoutParams();
                int newTopMargin = dp(themeMargin) + (AndroidUtilities.isTablet() ? 0 : AndroidUtilities.statusBarHeight);
                if (marginLayoutParams.topMargin != newTopMargin) {
                    marginLayoutParams.topMargin = newTopMargin;
                    themeFrameLayout.requestLayout();
                }""",
        """                MarginLayoutParams marginLayoutParams = (MarginLayoutParams) themeFrameLayout.getLayoutParams();
                int newTopMargin = dp(themeMargin) + (AndroidUtilities.isTablet() ? 0 : AndroidUtilities.statusBarHeight);
                if (marginLayoutParams.topMargin != newTopMargin) {
                    marginLayoutParams.topMargin = newTopMargin;
                    themeFrameLayout.requestLayout();
                }
                if (serverConfigButton != null) {
                    MarginLayoutParams srvLp = (MarginLayoutParams) serverConfigButton.getLayoutParams();
                    int srvTop = dp(12) + (AndroidUtilities.isTablet() ? 0 : AndroidUtilities.statusBarHeight);
                    if (srvLp.topMargin != srvTop) {
                        srvLp.topMargin = srvTop;
                        serverConfigButton.requestLayout();
                    }
                }""",
        "srvLp.topMargin",
        "IntroActivity.java layout",
    )
    patch_file(
        intro_path,
        "        frameContainerView.addView(themeFrameLayout, LayoutHelper.createFrame(64, 64, Gravity.TOP | Gravity.RIGHT, 0, themeMargin, themeMargin, 0));",
        "        frameContainerView.addView(themeFrameLayout, LayoutHelper.createFrame(64, 64, Gravity.TOP | Gravity.RIGHT, 0, themeMargin, themeMargin, 0));\n        serverConfigButton = com.focusgram.ui.FocusGramServerConfig.createServerButton(context, false);\n        frameContainerView.addView(serverConfigButton, LayoutHelper.createFrame(LayoutHelper.WRAP_CONTENT, 32, Gravity.TOP | Gravity.LEFT, 16, 12, 0, 0));",
        "FocusGramServerConfig.createServerButton(context, false)",
        "IntroActivity.java server button",
    )

    login_path = src_main / "java" / "org" / "telegram" / "ui" / "LoginActivity.java"
    patch_file(
        login_path,
        "    private ImageView proxyButtonView;",
        "    private ImageView proxyButtonView;\n    private TextView serverConfigButton;",
        "serverConfigButton",
        "LoginActivity.java field",
    )
    patch_file(
        login_path,
        """                marginLayoutParams = (MarginLayoutParams) proxyButtonView.getLayoutParams();
                marginLayoutParams.topMargin = AndroidUtilities.dp(16) + statusBarHeight;""",
        """                marginLayoutParams = (MarginLayoutParams) proxyButtonView.getLayoutParams();
                marginLayoutParams.topMargin = AndroidUtilities.dp(16) + statusBarHeight;

                if (serverConfigButton != null) {
                    marginLayoutParams = (MarginLayoutParams) serverConfigButton.getLayoutParams();
                    marginLayoutParams.topMargin = AndroidUtilities.dp(16) + statusBarHeight;
                }""",
        "serverConfigButton != null",
        "LoginActivity.java onMeasure",
    )
    patch_file(
        login_path,
        "        updateProxyButton(false, true);",
        "        updateProxyButton(false, true);\n        serverConfigButton = com.focusgram.ui.FocusGramServerConfig.createServerButton(context, false);\n        sizeNotifierFrameLayout.addView(serverConfigButton, LayoutHelper.createFrame(LayoutHelper.WRAP_CONTENT, 32, Gravity.CENTER_HORIZONTAL | Gravity.TOP, 0, 16, 0, 0));",
        "FocusGramServerConfig.createServerButton(context, false)",
        "LoginActivity.java server button",
    )


if __name__ == "__main__":
    main()
