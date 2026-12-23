#!/usr/bin/env python3
"""Apply FocusGram adaptations on top of the pinned backend/gramsrv cmd/telesrv-admin:

1. Real server-side bulk gift / NFT grant endpoint:
     POST /api/actions/give-gift-all  (gated by permissionGiftsManage)
   Uses the existing readStore Postgres pool to list eligible real users
   (non-bot, non-deleted, non-system) and delivers through gramsrv's existing
   atomic/idempotent /v1/gifts/give API with deterministic command IDs.
2. Full FocusGram rebranding of cmd/telesrv-admin/web (index.html, LoginPage,
   Layout, en/zh/ru i18n, vector logo).
3. Clear OWNER vs ADMIN separation in the UI:
   - Role badge (OWNER / ADMIN) in topbar derived from session permissions
     (still enforced strictly on the server).
   - Quick role presets (ADMIN Moderator, Support, Economy) in OperatorModal.
4. Bulk Gift / NFT "All users" mode tab directly inside GiveGiftForm.tsx.

Safe to re-run (idempotent). Does not commit inside the submodule.
"""
import os
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GRAMSRV = Path(os.environ.get("OPRYGRAM_GRAMSRV_DIR", str(ROOT / "backend" / "gramsrv")))
ADMIN_DIR = GRAMSRV / "cmd" / "telesrv-admin"
WEB_DIR = ADMIN_DIR / "web"

GIVE_GIFTS_ALL_GO = r'''package main

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"unicode/utf8"

	"telesrv/internal/admin"
	"telesrv/internal/domain"
)

const (
	giveGiftAllDefaultMaxUsers = 5000
	giveGiftAllHardMaxUsers    = 25000
	actionGiveGiftAll          = "gifts.give_all"
)

type giveGiftAllAPIRequest struct {
	CommandID           string `json:"command_id"`
	Reason              string `json:"reason"`
	Confirm             bool   `json:"confirm"`
	GiftID              int64  `json:"gift_id,string"`
	HideName            bool   `json:"hide_name"`
	Message             string `json:"message"`
	Upgrade             bool   `json:"upgrade"`
	ModelAttributeID    int64  `json:"model_attribute_id,string"`
	PatternAttributeID  int64  `json:"pattern_attribute_id,string"`
	BackdropAttributeID int64  `json:"backdrop_attribute_id,string"`
	MaxUsers            int    `json:"max_users"`
}

// ListEligibleGiftRecipientIDs returns real user IDs eligible for bulk gift/NFT
// delivery (excludes bots, deleted accounts, and built-in system accounts).
func (s *readStore) ListEligibleGiftRecipientIDs(ctx context.Context, limit int) ([]int64, error) {
	if s == nil || s.pool == nil {
		return nil, fmt.Errorf("read store is not configured")
	}
	if limit <= 0 {
		limit = giveGiftAllDefaultMaxUsers
	}
	if limit > giveGiftAllHardMaxUsers {
		limit = giveGiftAllHardMaxUsers
	}
	rows, err := s.pool.Query(ctx, `
SELECT id FROM users
WHERE NOT is_bot
  AND deleted_at IS NULL
  AND id <> ALL($1::bigint[])
ORDER BY id
LIMIT $2`, systemAccountIDs, limit)
	if err != nil {
		return nil, fmt.Errorf("list eligible gift recipients: %w", err)
	}
	defer rows.Close()
	ids := make([]int64, 0, 64)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("scan gift recipient id: %w", err)
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// handleGiveGiftAllAPI delivers a catalog gift or collectible NFT to every
// eligible real user via gramsrv's existing atomic/idempotent /v1/gifts/give
// endpoint. Dry-run previews the exact recipient count without mutating state.
func (s *server) handleGiveGiftAllAPI(w http.ResponseWriter, r *http.Request) {
	var body giveGiftAllAPIRequest
	if !decodeAction(w, r, &body) {
		return
	}
	if body.GiftID <= 0 {
		writeAPIError(w, http.StatusBadRequest, "gift_id is required")
		return
	}
	reason := strings.TrimSpace(body.Reason)
	if reason == "" {
		writeAPIError(w, http.StatusBadRequest, "reason is required")
		return
	}
	msg := strings.TrimSpace(body.Message)
	if utf8.RuneCountInString(msg) > 128 {
		writeAPIError(w, http.StatusBadRequest, "gift message must be <= 128 characters")
		return
	}
	if !body.Upgrade && (body.ModelAttributeID > 0 || body.PatternAttributeID > 0 || body.BackdropAttributeID > 0) {
		writeAPIError(w, http.StatusBadRequest, "collectible attributes require upgrade")
		return
	}
	maxUsers := body.MaxUsers
	if maxUsers <= 0 {
		maxUsers = giveGiftAllDefaultMaxUsers
	}
	if maxUsers > giveGiftAllHardMaxUsers {
		maxUsers = giveGiftAllHardMaxUsers
	}

	meta := s.commandMetaFromAPI(r, body.CommandID, reason, body.Confirm, "give-gift-all")
	var (
		userIDs []int64
		err     error
	)
	if s.giftRecipientLister != nil {
		userIDs, err = s.giftRecipientLister(r.Context(), maxUsers)
	} else {
		userIDs, err = s.read.ListEligibleGiftRecipientIDs(r.Context(), maxUsers)
	}
	if err != nil {
		writeCommandResultAPI(w, admin.CommandResult{
			CommandID: meta.CommandID,
			Action:    actionGiveGiftAll,
			Status:    "failed",
			DryRun:    meta.DryRun,
			Message:   "failed to resolve recipient list",
		}, err)
		return
	}

	details := map[string]any{
		"gift_id":         body.GiftID,
		"upgrade":         body.Upgrade,
		"hide_name":       body.HideName,
		"eligible_users":  len(userIDs),
		"max_users":       maxUsers,
		"would_grant_all": true,
	}
	if msg != "" {
		details["message"] = msg
	}
	if meta.DryRun {
		writeJSON(w, http.StatusOK, admin.CommandResult{
			CommandID: meta.CommandID,
			Action:    actionGiveGiftAll,
			Status:    "dry_run",
			DryRun:    true,
			Message:   fmt.Sprintf("dry-run completed: %d eligible users", len(userIDs)),
			Details:   details,
		})
		return
	}

	granted := 0
	failed := 0
	exhausted := false
	sampleErrors := make([]string, 0, 5)
	for _, uid := range userIDs {
		req := admin.GiveGiftRequest{
			CommandMeta: admin.CommandMeta{
				CommandID: fmt.Sprintf("%s-u%d", meta.CommandID, uid),
				Actor:     meta.Actor,
				Reason:    reason,
				DryRun:    false,
			},
			SenderUserID:        domain.OfficialSystemUserID,
			UserID:              uid,
			GiftID:              body.GiftID,
			HideName:            body.HideName,
			Message:             msg,
			Upgrade:             body.Upgrade,
			ModelAttributeID:    body.ModelAttributeID,
			PatternAttributeID:  body.PatternAttributeID,
			BackdropAttributeID: body.BackdropAttributeID,
		}
		_, callErr := s.callAdminAPI(r.Context(), "/v1/gifts/give", req)
		if callErr != nil {
			failed++
			if len(sampleErrors) < 5 {
				sampleErrors = append(sampleErrors, fmt.Sprintf("user %d: %s", uid, callErr.Error()))
			}
			if strings.Contains(strings.ToLower(callErr.Error()), "supply is exhausted") {
				exhausted = true
				break
			}
			continue
		}
		granted++
	}

	details["granted"] = granted
	details["failed"] = failed
	details["supply_exhausted"] = exhausted
	if len(sampleErrors) > 0 {
		details["sample_errors"] = sampleErrors
	}
	status := "completed"
	if granted == 0 && failed > 0 {
		status = "failed"
	} else if failed > 0 {
		status = "partial"
	}
	writeJSON(w, http.StatusOK, admin.CommandResult{
		CommandID: meta.CommandID,
		Action:    actionGiveGiftAll,
		Status:    status,
		DryRun:    false,
		Message:   fmt.Sprintf("bulk gift delivery finished: granted=%d failed=%d", granted, failed),
		Details:   details,
	})
}
'''

GIVE_GIFTS_ALL_TEST_GO = r'''package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"telesrv/internal/admin"
)

func TestGiveGiftAllValidation(t *testing.T) {
	s := &server{
		giftRecipientLister: func(ctx context.Context, limit int) ([]int64, error) {
			return []int64{101, 102}, nil
		},
	}

	cases := []struct {
		name string
		body string
		want int
	}{
		{"missing gift_id", `{"reason":"event","confirm":false}`, http.StatusBadRequest},
		{"missing reason", `{"gift_id":"7","confirm":false}`, http.StatusBadRequest},
		{"attrs without upgrade", `{"gift_id":"7","reason":"event","upgrade":false,"model_attribute_id":"1","confirm":false}`, http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/actions/give-gift-all", bytes.NewBufferString(tc.body))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			s.handleGiveGiftAllAPI(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status=%d want=%d body=%s", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

func TestGiveGiftAllDryRunAndExecute(t *testing.T) {
	var (
		mu       sync.Mutex
		received []admin.GiveGiftRequest
	)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/gifts/give" {
			http.NotFound(w, r)
			return
		}
		var req admin.GiveGiftRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		mu.Lock()
		received = append(received, req)
		mu.Unlock()
		writeJSON(w, http.StatusOK, admin.CommandResult{
			CommandID: req.CommandID,
			Action:    admin.ActionGiveGift,
			Status:    "completed",
			Message:   "collectible gift granted",
		})
	}))
	defer upstream.Close()

	s := &server{
		cfg: uiConfig{
			AdminAPIURL:   upstream.URL,
			AdminAPIToken: "test-token",
		},
		giftRecipientLister: func(ctx context.Context, limit int) ([]int64, error) {
			return []int64{10, 20, 30}, nil
		},
	}

	// Dry-run must NOT call upstream.
	dryReq := httptest.NewRequest(http.MethodPost, "/api/actions/give-gift-all",
		bytes.NewBufferString(`{"gift_id":"42","reason":"launch","upgrade":true,"confirm":false}`))
	dryReq.Header.Set("Content-Type", "application/json")
	dryRec := httptest.NewRecorder()
	s.handleGiveGiftAllAPI(dryRec, dryReq)
	if dryRec.Code != http.StatusOK {
		t.Fatalf("dry-run status=%d body=%s", dryRec.Code, dryRec.Body.String())
	}
	var dryRes admin.CommandResult
	if err := json.Unmarshal(dryRec.Body.Bytes(), &dryRes); err != nil {
		t.Fatalf("decode dry-run: %v", err)
	}
	if !dryRes.DryRun || dryRes.Details["eligible_users"] != float64(3) {
		t.Fatalf("unexpected dry-run result: %+v", dryRes)
	}
	if len(received) != 0 {
		t.Fatalf("dry-run called upstream %d times", len(received))
	}

	// Confirmed run calls upstream once per eligible user with unique command IDs.
	execReq := httptest.NewRequest(http.MethodPost, "/api/actions/give-gift-all",
		bytes.NewBufferString(`{"gift_id":"42","reason":"launch","upgrade":true,"message":"Welcome to FocusGram","confirm":true,"command_id":"exec-test-1"}`))
	execReq.Header.Set("Content-Type", "application/json")
	execRec := httptest.NewRecorder()
	s.handleGiveGiftAllAPI(execRec, execReq)
	if execRec.Code != http.StatusOK {
		t.Fatalf("exec status=%d body=%s", execRec.Code, execRec.Body.String())
	}
	var execRes admin.CommandResult
	if err := json.Unmarshal(execRec.Body.Bytes(), &execRes); err != nil {
		t.Fatalf("decode exec: %v", err)
	}
	if execRes.Status != "completed" || execRes.Details["granted"] != float64(3) || execRes.Details["failed"] != float64(0) {
		t.Fatalf("unexpected exec result: %+v", execRes)
	}
	if len(received) != 3 {
		t.Fatalf("got %d upstream calls, want 3", len(received))
	}
	seen := map[string]bool{}
	for _, r := range received {
		if seen[r.CommandID] {
			t.Fatalf("duplicate command_id: %s", r.CommandID)
		}
		seen[r.CommandID] = true
		if !r.Upgrade || r.GiftID != 42 {
			t.Fatalf("unexpected forwarded request: %+v", r)
		}
	}
}
'''


def patch_file(path: Path, replacements: list[tuple[str, str, str]]) -> None:
    if not path.is_file():
        raise SystemExit(f"Missing expected file: {path}")
    text = path.read_text(encoding="utf-8")
    changed = False
    for old, new, label in replacements:
        if new in text:
            continue
        if old not in text:
            raise SystemExit(f"Could not locate anchor for '{label}' in {path}")
        text = text.replace(old, new, 1)
        changed = True
    if changed:
        path.write_text(text, encoding="utf-8")
        print(f"Patched {path.relative_to(GRAMSRV)}")


def patch_go_backend() -> None:
    (ADMIN_DIR / "givegifts_all.go").write_text(GIVE_GIFTS_ALL_GO, encoding="utf-8")
    (ADMIN_DIR / "givegifts_all_test.go").write_text(GIVE_GIFTS_ALL_TEST_GO, encoding="utf-8")
    print("Wrote cmd/telesrv-admin/givegifts_all.go and givegifts_all_test.go")

    server_go = ADMIN_DIR / "server.go"
    patch_file(
        server_go,
        [
            (
                "\tproxyPolicy trustedproxy.Policy\n",
                "\tproxyPolicy trustedproxy.Policy\n\tgiftRecipientLister func(ctx context.Context, limit int) ([]int64, error)\n",
                "giftRecipientLister field on server struct",
            ),
            (
                '\tmux.Handle("POST /api/actions/give-gift", s.scopedRoute(permissionGiftsManage, http.HandlerFunc(s.handleGiveGiftAPI)))',
                '\tmux.Handle("POST /api/actions/give-gift", s.scopedRoute(permissionGiftsManage, http.HandlerFunc(s.handleGiveGiftAPI)))\n'
                '\tmux.Handle("POST /api/actions/give-gift-all", s.scopedRoute(permissionGiftsManage, http.HandlerFunc(s.handleGiveGiftAllAPI)))',
                "POST /api/actions/give-gift-all route",
            ),
        ],
    )


def patch_web_ui() -> None:
    # 1. Vector logo
    brand_icon = ROOT / "assets" / "focusgram-icon.png"
    if brand_icon.is_file():
        pub = WEB_DIR / "public"
        pub.mkdir(parents=True, exist_ok=True)
        shutil.copy2(brand_icon, pub / "focusgram-logo.png")

    # 2. index.html branding
    patch_file(
        WEB_DIR / "index.html",
        [
            (
                "<title>telesrv admin</title>",
                "<title>FocusGram Owner / Admin</title>",
                "HTML title",
            ),
            (
                "</head>",
                '<link rel="icon" type="image/png" href="/focusgram-logo.png" /></head>',
                "HTML favicon",
            ),
        ],
    )

    # 3. LoginPage.tsx branding
    patch_file(
        WEB_DIR / "src" / "pages" / "LoginPage.tsx",
        [
            (
                "<strong>telesrv</strong>",
                '<strong><img src="/focusgram-logo.png" alt="" style={{ width: 28, height: 28, objectFit: "cover", borderRadius: 7, verticalAlign: "middle", marginRight: 8 }} />FocusGram</strong>',
                "LoginPage brand heading",
            ),
        ],
    )

    # 4. Layout.tsx branding + OWNER/ADMIN role badge in topbar
    layout_path = WEB_DIR / "src" / "components" / "Layout.tsx"
    layout_text = layout_path.read_text(encoding="utf-8")
    layout_text = layout_text.replace(
        "<strong>telesrv</strong>",
        '<strong><img src="/focusgram-logo.png" alt="" style={{ width: 28, height: 28, objectFit: "cover", borderRadius: 7, verticalAlign: "middle", marginRight: 8 }} />FocusGram</strong>',
        1,
    )
    layout_text = layout_text.replace(
        'const brandName = identity?.name?.trim() || "telesrv";',
        'const brandName = "FocusGram";',
        1,
    )
    if "const roleLabel =" not in layout_text:
        old_title_effect = "  useEffect(() => {\n    document.title = `${brandName} admin`;\n  }, [brandName]);"
        new_title_effect = (
            '  const roleLabel = can("*") || (can("admins.manage") && can("server.manage")) ? "OWNER" : "ADMIN";\n'
            "  useEffect(() => {\n"
            "    document.title = `${brandName} ${roleLabel}`;\n"
            "  }, [brandName, roleLabel]);"
        )
        if old_title_effect not in layout_text:
            raise SystemExit("Could not locate document.title effect in Layout.tsx")
        layout_text = layout_text.replace(old_title_effect, new_title_effect, 1)
    if "oprygram-role-badge" not in layout_text:
        old_actor = '<span className="actor-pill"><UserRound size={14} /> {actor}</span>'
        new_actor = '<span className="actor-pill oprygram-role-badge"><UserRound size={14} /> {roleLabel} · {actor}</span>'
        if old_actor not in layout_text:
            raise SystemExit("Could not locate actor-pill in Layout.tsx")
        layout_text = layout_text.replace(old_actor, new_actor, 1)
    layout_path.write_text(layout_text, encoding="utf-8")
    print("Patched cmd/telesrv-admin/web/src/components/Layout.tsx")

    # 5. i18n.tsx visible strings
    i18n_path = WEB_DIR / "src" / "i18n.tsx"
    i18n_text = i18n_path.read_text(encoding="utf-8")
    i18n_text = (
        i18n_text
        .replace('"app.title": "telesrv admin"', '"app.title": "FocusGram Owner / Admin"')
        .replace('"app.title": "telesrv 管理后台"', '"app.title": "FocusGram 管理后台"')
        .replace("777000 (Telesrv)", "777000 (FocusGram)")
        .replace("777000（Telesrv）", "777000（FocusGram）")
        .replace("next telesrv restart", "next FocusGram restart")
        .replace("перезапуска telesrv", "перезапуска FocusGram")
        .replace("telesrv 重启后生效", "FocusGram 重启后生效")
    )
    i18n_path.write_text(i18n_text, encoding="utf-8")
    print("Rebranded web/src/i18n.tsx")

    # 6. AdminUsersPage.tsx: add quick OWNER/ADMIN role presets
    admin_users_path = WEB_DIR / "src" / "pages" / "AdminUsersPage.tsx"
    admin_users_text = admin_users_path.read_text(encoding="utf-8")
    preset_marker = "OPRYGRAM_ROLE_PRESETS"
    if preset_marker not in admin_users_text:
        anchor = "          <PermissionPicker\n"
        if anchor not in admin_users_text:
            raise SystemExit("Could not find <PermissionPicker anchor in AdminUsersPage.tsx")
        preset_ui = """          {/* OPRYGRAM_ROLE_PRESETS */}
          <div className="toolbar" style={{ flexWrap: "wrap", marginBottom: "0.75rem" }}>
            <span className="muted" style={{ fontSize: "0.8rem", marginRight: "0.25rem" }}>Role preset:</span>
            {[
              {
                label: "ADMIN (Moderation)",
                perms: ["dashboard.read", "accounts.read", "accounts.manage", "channels.read", "channels.manage", "messages.read", "messages.manage", "moderation.review", "audit.read"],
              },
              {
                label: "Support",
                perms: ["dashboard.read", "accounts.read", "messages.read", "moderation.review", "verification.review"],
              },
              {
                label: "Economy / Gifts",
                perms: ["dashboard.read", "accounts.read", "stars.read", "gifts.read", "gifts.manage", "premium.manage", "prices.manage"],
              },
              {
                label: "Co-OWNER (No secrets)",
                perms: available.filter((p) => p !== "server.secrets.write"),
              },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="btn compact-btn"
                onClick={() => setPermissions(preset.perms.filter((p) => available.includes(p)))}
              >
                {preset.label}
              </button>
            ))}
          </div>

"""
        admin_users_text = admin_users_text.replace(anchor, preset_ui + anchor, 1)
        admin_users_path.write_text(admin_users_text, encoding="utf-8")
        print("Added OWNER/ADMIN role presets to AdminUsersPage.tsx")

    # 7. GiveGiftForm.tsx: add "All Users (Bulk)" mode wired to POST /api/actions/give-gift-all
    form_path = WEB_DIR / "src" / "pages" / "GiveGiftForm.tsx"
    form_text = form_path.read_text(encoding="utf-8")
    if 'give-gift-all' not in form_text:
        replacements = [
            (
                'type RecipientKind = "user" | "channel";',
                'type RecipientKind = "user" | "channel" | "all";',
                "RecipientKind union",
            ),
            (
                'const upgradable = kind === "user" && upgrade;',
                'const upgradable = (kind === "user" || kind === "all") && upgrade;',
                "upgradable condition",
            ),
            (
                """  function buildPayload(confirm: boolean): Record<string, unknown> {
    return {
      gift_id: gift.GiftID,
      // Gifts are always sent from the official system account (777000).
      sender_user_id: Number(SYSTEM_SENDER),
      user_id: kind === "user" ? recipientID : 0,
      channel_id: kind === "channel" ? recipientID : 0,
      hide_name: hideName,
      message: message.trim(),
      upgrade: upgradable,
      model_attribute_id: upgradable ? modelID : "0",
      pattern_attribute_id: upgradable ? patternID : "0",
      backdrop_attribute_id: upgradable ? backdropID : "0",
      reason: reason.trim(),
      confirm
    };
  }""",
                """  function buildPayload(confirm: boolean): Record<string, unknown> {
    if (kind === "all") {
      return {
        gift_id: gift.GiftID,
        hide_name: hideName,
        message: message.trim(),
        upgrade: upgradable,
        model_attribute_id: upgradable ? modelID : "0",
        pattern_attribute_id: upgradable ? patternID : "0",
        backdrop_attribute_id: upgradable ? backdropID : "0",
        reason: reason.trim(),
        confirm
      };
    }
    return {
      gift_id: gift.GiftID,
      // Gifts are always sent from the official system account (777000).
      sender_user_id: Number(SYSTEM_SENDER),
      user_id: kind === "user" ? recipientID : 0,
      channel_id: kind === "channel" ? recipientID : 0,
      hide_name: hideName,
      message: message.trim(),
      upgrade: upgradable,
      model_attribute_id: upgradable ? modelID : "0",
      pattern_attribute_id: upgradable ? patternID : "0",
      backdrop_attribute_id: upgradable ? backdropID : "0",
      reason: reason.trim(),
      confirm
    };
  }""",
                "buildPayload bulk branch",
            ),
            (
                """    if (recipientID <= 0) {
      setError(t("giveGift.recipientRequired"));
      return;
    }""",
                """    if (kind !== "all" && recipientID <= 0) {
      setError(t("giveGift.recipientRequired"));
      return;
    }""",
                "recipient check bulk branch",
            ),
            (
                'const commandResult = await api.action("/api/actions/give-gift", buildPayload(confirm));',
                'const endpoint = kind === "all" ? "/api/actions/give-gift-all" : "/api/actions/give-gift";\n      const commandResult = await api.action(endpoint, buildPayload(confirm));',
                "bulk action endpoint",
            ),
            (
                """        <button type="button" className={`btn ${kind === "channel" ? "primary" : ""}`} onClick={() => { setKind("channel"); setUpgrade(false); setResult(null); }}>
          <Users size={15} /> {t("giveGift.recipientChannel")}
        </button>
      </div>

      {kind === "user"
        ? <UserPicker label={t("giveGift.pickUser")} value={user} onChange={(row) => { setUser(row); setResult(null); }} />
        : <ChannelPicker label={t("giveGift.pickChannel")} value={channel} onChange={(row) => { setChannel(row); setResult(null); }} />}""",
                """        <button type="button" className={`btn ${kind === "channel" ? "primary" : ""}`} onClick={() => { setKind("channel"); setUpgrade(false); setResult(null); }}>
          <Users size={15} /> {t("giveGift.recipientChannel")}
        </button>
        <button type="button" className={`btn ${kind === "all" ? "primary" : ""}`} onClick={() => { setKind("all"); setResult(null); }}>
          <Gift size={15} /> All users (Bulk)
        </button>
      </div>

      {kind === "user" && <UserPicker label={t("giveGift.pickUser")} value={user} onChange={(row) => { setUser(row); setResult(null); }} />}
      {kind === "channel" && <ChannelPicker label={t("giveGift.pickChannel")} value={channel} onChange={(row) => { setChannel(row); setResult(null); }} />}
      {kind === "all" && <Alert>Bulk mode delivers this gift/NFT to every real active user via /api/actions/give-gift-all. Run dry-run first to verify eligible_users count.</Alert>}""",
                "All users tab UI",
            ),
            (
                '{kind === "user" && (',
                '{(kind === "user" || kind === "all") && (',
                "upgrade controls for bulk NFT grant",
            ),
        ]
        for old, new, label in replacements:
            if old not in form_text:
                raise SystemExit(f"Could not locate anchor '{label}' in GiveGiftForm.tsx")
            form_text = form_text.replace(old, new, 1)
        form_path.write_text(form_text, encoding="utf-8")
        print("Added bulk All Users NFT/gift tab to GiveGiftForm.tsx")


def main() -> None:
    if not ADMIN_DIR.is_dir():
        raise SystemExit(f"cmd/telesrv-admin not found at {ADMIN_DIR}. Initialize backend/gramsrv submodule first.")
    patch_go_backend()
    patch_web_ui()
    print("FocusGram admin patches applied successfully.")


if __name__ == "__main__":
    main()
