#!/usr/bin/env python3
"""Integrate FocusGram assets (gifts catalog, stars & NFT SVGs) and native Java
helpers (NftOrbitView, FocusGramCatalog, FocusGramFonts) into android/gramsrv-telegram.

Safe to re-run (idempotent). Does not commit inside the submodule.
"""
import os
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLIENT = Path(os.environ.get("OPRYGRAM_CLIENT_DIR", str(ROOT / "android" / "gramsrv-telegram")))
ASSETS_DST = CLIENT / "TMessagesProj" / "src" / "main" / "assets" / "focusgram"
JAVA_DST = CLIENT / "TMessagesProj" / "src" / "main" / "java" / "com" / "focusgram" / "ui"

NFT_ORBIT_JAVA = r'''package com.focusgram.ui;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.SweepGradient;
import android.util.AttributeSet;
import android.view.View;
import android.view.animation.LinearInterpolator;

/**
 * Smooth hardware-accelerated solar-system orbit ring drawn around user avatars.
 * Renders up to 9 collectible NFT orbs colored by rarity (Legendary/Epic/Rare/Uncommon).
 */
public class NftOrbitView extends View {
    public static final int MAX_ORBS = 9;

    private static final int[] DEFAULT_COLORS = new int[] {
        Color.parseColor("#FFB800"), // Legendary gold
        Color.parseColor("#B36BFF"), // Epic violet
        Color.parseColor("#4CA6FF"), // Rare blue
        Color.parseColor("#2ED573"), // Uncommon emerald
        Color.parseColor("#FF6B81"), // Crimson rose
        Color.parseColor("#00D2FF"), // Cosmic cyan
        Color.parseColor("#FFD32A"), // Royal star
        Color.parseColor("#A29BFE"), // Mystic lilac
        Color.parseColor("#FFA502"), // Amber flame
    };

    private final Paint orbitPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint glowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint orbPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint corePaint = new Paint(Paint.ANTI_ALIAS_FLAG);

    private int nftCount = 0;
    private float angleDeg = 0f;
    private ValueAnimator animator;

    public NftOrbitView(Context context) {
        this(context, null);
    }

    public NftOrbitView(Context context, AttributeSet attrs) {
        this(context, attrs, 0);
    }

    public NftOrbitView(Context context, AttributeSet attrs, int defStyleAttr) {
        super(context, attrs, defStyleAttr);
        orbitPaint.setStyle(Paint.Style.STROKE);
        orbitPaint.setStrokeWidth(Math.max(1f, context.getResources().getDisplayMetrics().density));
        orbitPaint.setColor(0x44FFFFFF);
        glowPaint.setStyle(Paint.Style.FILL);
        orbPaint.setStyle(Paint.Style.FILL);
        corePaint.setStyle(Paint.Style.FILL);
        corePaint.setColor(Color.WHITE);
    }

    public void setNftCount(int count) {
        int clamped = Math.max(0, Math.min(MAX_ORBS, count));
        if (clamped == nftCount) {
            return;
        }
        nftCount = clamped;
        updateAnimationState();
        invalidate();
    }

    public int getNftCount() {
        return nftCount;
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        if (w > 0 && h > 0) {
            orbitPaint.setShader(new SweepGradient(
                w / 2f, h / 2f,
                new int[] { 0x11FFB800, 0x66B36BFF, 0x664CA6FF, 0x11FFB800 },
                null
            ));
        }
    }

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        updateAnimationState();
    }

    @Override
    protected void onDetachedFromWindow() {
        stopAnimator();
        super.onDetachedFromWindow();
    }

    private void updateAnimationState() {
        if (nftCount > 0 && isAttachedToWindow()) {
            if (animator == null) {
                animator = ValueAnimator.ofFloat(0f, 360f);
                animator.setDuration(24000L);
                animator.setRepeatCount(ValueAnimator.INFINITE);
                animator.setInterpolator(new LinearInterpolator());
                animator.addUpdateListener(animation -> {
                    angleDeg = (Float) animation.getAnimatedValue();
                    invalidate();
                });
                animator.start();
            }
        } else {
            stopAnimator();
        }
    }

    private void stopAnimator() {
        if (animator != null) {
            animator.cancel();
            animator = null;
        }
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (nftCount <= 0) {
            return;
        }
        float cx = getWidth() / 2f;
        float cy = getHeight() / 2f;
        float density = getResources().getDisplayMetrics().density;
        float orbRadius = 5f * density;
        float orbitRadius = Math.max(0f, Math.min(cx, cy) - orbRadius * 2f);

        canvas.save();
        canvas.rotate(angleDeg, cx, cy);
        canvas.drawCircle(cx, cy, orbitRadius, orbitPaint);
        canvas.restore();

        double step = 360.0 / nftCount;
        for (int i = 0; i < nftCount; i++) {
            double rad = Math.toRadians(angleDeg + i * step);
            float ox = cx + (float) (Math.cos(rad) * orbitRadius);
            float oy = cy + (float) (Math.sin(rad) * orbitRadius);
            int color = DEFAULT_COLORS[i % DEFAULT_COLORS.length];

            glowPaint.setColor((color & 0x00FFFFFF) | 0x44000000);
            canvas.drawCircle(ox, oy, orbRadius * 1.9f, glowPaint);

            orbPaint.setColor(color);
            canvas.drawCircle(ox, oy, orbRadius, orbPaint);

            canvas.drawCircle(ox - orbRadius * 0.28f, oy - orbRadius * 0.28f, orbRadius * 0.28f, corePaint);
        }
    }
}
'''

CATALOG_JAVA = r'''package com.focusgram.ui;

import android.content.Context;
import android.graphics.Color;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Loads the bundled FocusGram gifts catalog (assets/focusgram/gifts.json) and NFT metadata.
 * Internal prices are FocusGram values; live balances and ownership remain server-authoritative.
 */
public final class FocusGramCatalog {
    public static final class GiftEntry {
        public final String id;
        public final String name;
        public final String assetPath;
        public final String rarity;
        public final int internalStars;

        public GiftEntry(String id, String name, String assetPath, String rarity, int internalStars) {
            this.id = id;
            this.name = name;
            this.assetPath = assetPath;
            this.rarity = rarity;
            this.internalStars = internalStars;
        }

        public int rarityColor() {
            if (rarity == null) return Color.parseColor("#9BA1A6");
            switch (rarity.toLowerCase()) {
                case "legendary": return Color.parseColor("#FFB800");
                case "epic": return Color.parseColor("#B36BFF");
                case "rare": return Color.parseColor("#4CA6FF");
                case "uncommon": return Color.parseColor("#2ED573");
                default: return Color.parseColor("#9BA1A6");
            }
        }
    }

    private static volatile List<GiftEntry> cached;

    private FocusGramCatalog() {}

    public static List<GiftEntry> loadGifts(Context context) {
        List<GiftEntry> current = cached;
        if (current != null) {
            return current;
        }
        synchronized (FocusGramCatalog.class) {
            if (cached != null) {
                return cached;
            }
            List<GiftEntry> result = new ArrayList<>();
            try (InputStream in = context.getAssets().open("focusgram/gifts.json")) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
                JSONObject root = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
                JSONArray arr = root.optJSONArray("gifts");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject item = arr.optJSONObject(i);
                        if (item == null) continue;
                        String image = item.optString("image", "").replaceFirst("^/", "");
                        result.add(new GiftEntry(
                            item.optString("id", ""),
                            item.optString("name", "Gift"),
                            "focusgram/" + image,
                            item.optString("rarity", "common"),
                            item.optInt("internalStars", 0)
                        ));
                    }
                }
            } catch (Exception ignored) {
                // Keep empty list rather than crashing if assets are missing.
            }
            cached = Collections.unmodifiableList(result);
            return cached;
        }
    }
}
'''

FONTS_JAVA = r'''package com.focusgram.ui;

import android.content.Context;
import android.graphics.Typeface;

/**
 * Provides FocusGram's expressive display typeface (Damon Salvatore gothic-serif feel).
 * Loads assets/fonts/focusgram_display.ttf when bundled, otherwise falls back safely
 * to the platform SERIF italic typeface without relying on external downloads.
 */
public final class FocusGramFonts {
    private static volatile Typeface displayCache;

    private FocusGramFonts() {}

    public static Typeface display(Context context) {
        Typeface tf = displayCache;
        if (tf != null) {
            return tf;
        }
        synchronized (FocusGramFonts.class) {
            if (displayCache != null) {
                return displayCache;
            }
            try {
                displayCache = Typeface.createFromAsset(context.getAssets(), "fonts/focusgram_display.ttf");
            } catch (Exception ignored) {
                displayCache = Typeface.create(Typeface.SERIF, Typeface.BOLD_ITALIC);
            }
            return displayCache;
        }
    }
}
'''


def copy_tree_files(src: Path, dst: Path, pattern: str) -> int:
    if not src.is_dir():
        return 0
    dst.mkdir(parents=True, exist_ok=True)
    count = 0
    for f in sorted(src.glob(pattern)):
        if f.is_file():
            shutil.copy2(f, dst / f.name)
            count += 1
    return count


def main() -> None:
    if not (CLIENT / "TMessagesProj" / "src" / "main").is_dir():
        raise SystemExit(f"Android client source missing at {CLIENT}. Initialize submodules first.")

    # Copy FocusGram assets
    ASSETS_DST.mkdir(parents=True, exist_ok=True)
    n_nft = copy_tree_files(ROOT / "assets" / "nft", ASSETS_DST / "nft", "*.svg")
    n_stars = copy_tree_files(ROOT / "assets" / "stars", ASSETS_DST / "stars", "*.svg")
    n_gifts = copy_tree_files(ROOT / "assets" / "gifts", ASSETS_DST / "gifts", "*.jpg")
    cat_src = ROOT / "catalog" / "gifts.json"
    if cat_src.is_file():
        shutil.copy2(cat_src, ASSETS_DST / "gifts.json")

    # Write Java UI helpers
    JAVA_DST.mkdir(parents=True, exist_ok=True)
    (JAVA_DST / "NftOrbitView.java").write_text(NFT_ORBIT_JAVA, encoding="utf-8")
    (JAVA_DST / "FocusGramCatalog.java").write_text(CATALOG_JAVA, encoding="utf-8")
    (JAVA_DST / "FocusGramFonts.java").write_text(FONTS_JAVA, encoding="utf-8")

    print(f"Integrated FocusGram Android assets (gifts={n_gifts}, nft={n_nft}, stars={n_stars}) and UI helpers.")


if __name__ == "__main__":
    main()
