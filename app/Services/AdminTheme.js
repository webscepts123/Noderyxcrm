import { ADMIN_FONTS, resolveAdminAppearance } from "./CmsStore.js";

/**
 * Build the admin branding stylesheet served at /admin-theme.css.
 *
 * The CSP only allows same-origin stylesheets (no inline styles), so branding
 * is delivered as a real stylesheet loaded after cms.css / cms-workspace.css.
 * resolveAdminAppearance re-checks every value against a strict hex pattern or a
 * fixed list, so a hand-edited storage file can never inject arbitrary CSS.
 */
export function buildAdminThemeCss(appearance = {}) {
  const c = resolveAdminAppearance(appearance);
  const font = (id) => (ADMIN_FONTS.find((entry) => entry.id === id) ?? ADMIN_FONTS[0]).stack;
  const bodyFont = font(c.bodyFont);
  const headingFont = c.headingFont === "inherit" ? bodyFont : font(c.headingFont);
  const menuFont = c.menuFont === "inherit" ? bodyFont : font(c.menuFont);
  const size = Number(c.fontSize);
  const menuSize = Number(c.menuFontSize);
  const soft = (color, amount) => `color-mix(in srgb, ${color} ${amount}%, transparent)`;
  const overlay = soft(c.loginBg, Number(c.loginBgOverlay));
  const loginBackground = c.loginBgStyle === "image" && c.loginBgImage
    ? `linear-gradient(${overlay},${overlay}),url("${c.loginBgImage}") center/cover no-repeat ${c.loginBg}`
    : c.loginBgStyle === "solid" ? c.loginBg : `linear-gradient(135deg,${c.loginBg},${c.loginBgEnd})`;
  const loginButtonPadding = { small: "8px 16px", medium: "11px 18px", large: "15px 26px" }[c.loginButtonSize];
  const loginShadow = { none: "none", soft: "0 2px 8px #00000008", strong: "0 24px 60px #00000059" }[c.loginCardShadow];

  return `/* Generated from Admin settings → Appearance. */
:root{--accent:${c.accentColor};--dark:${c.sidebarBg}}
.admin-body,.login-body{--accent:${c.accentColor};--dark:${c.sidebarBg};--ink:${c.pageText};--muted:${c.pageMuted};--line:${c.borderColor};--paper:${c.pageBg}}

/* Typography */
.admin-body,.login-body{font-family:${bodyFont};font-size:${size}px}
.admin-body input,.admin-body textarea,.admin-body select{font-size:${size}px}
.admin-body label,.admin-body .button,.admin-body .primary,.admin-body .ghost,.cell.head,.stat span,.table-count{font-size:${size - 1}px}
.admin-body .panel h2{font-size:${size + 2}px}
.admin-main h1,.admin-main h2,.admin-main h3,.admin-brand,.login-card h1,.login-logo{font-family:${headingFont}}
.admin-nav,.sidebar .logout{font-family:${menuFont}}
.admin-nav a{font-size:${menuSize}px;font-weight:${c.menuFontWeight}}
.admin-nav a.active{font-weight:${Math.max(600, Number(c.menuFontWeight))}}
.sidebar .nav-section{font-size:${menuSize - 4}px}
.sidebar .logout button{font-size:${menuSize}px}
@media(min-width:901px){.nrx-rail .sidebar .nav-section,.nrx-rail .sidebar .logout button{font-size:0}}

/* Page content */
.admin-body{background:${c.pageBg};color:${c.pageText}}
.admin-main h1,.admin-main h2,.admin-main h3{color:${c.pageHeading}}
.admin-main label,.screen-options summary,.cell.head{color:${c.pageText}}
.kicker{color:${c.pageMuted}}
.admin-main .panel,.admin-main .stat,.admin-main .comment-card,.admin-main .upload-queue,.admin-main .media-item,.admin-main .menu-item,.admin-main .integration-group,.admin-main .screen-options,.admin-main .comment-tab:not(.active):not(.is-active),.admin-main .plugin-tab:not(.is-active),.admin-main .uq-item:not(.done):not(.error),.admin-main .ghost,.admin-main .copy-btn:not(:hover):not(.copied),.admin-main .insights-ranges,.admin-main .insights-message,.admin-main .builder-launch{background-color:${c.panelBg}}
.admin-main .integration-toggle{color:${c.pageText}}
.admin-main .integration-toggle:hover,.admin-main .ghost:hover,.admin-main .comment-reply,.admin-main .integration-count,.admin-main .tag:not(.on):not(.off),.admin-main .plugin-tab:not(.is-active) .plugin-tab-count,.admin-main .plugin-chip:not(.is-source),.admin-main .insights-ranges button:not([aria-pressed=true]):hover{background-color:${soft(c.pageText, 5)}}
.table-head,.admin-main .plugin-list-head{background:${c.tableHeadBg}}
.admin-body .table-row{border-color:${c.borderColor}}
.table-body .table-row:nth-child(even){background:${soft(c.pageText, 2)}}
.table-body .table-row:hover,.admin-main .plugin-row:hover{background:${c.tableHoverBg}}
.admin-main input:not([type=color]),.admin-main textarea,.admin-main select,.slug-input{background-color:${c.inputBg};color:${c.inputText}}
.admin-body input,.admin-body select,.login-body input{accent-color:${c.accentColor}}
.admin-body .publish-box{border-top-color:${c.accentColor}}
.admin-body a:focus-visible,.admin-body button:focus-visible,.admin-body input:focus-visible,.admin-body select:focus-visible,.admin-body textarea:focus-visible{outline-color:${c.accentColor}}

.admin-main .plugin-row{background:${soft(c.pageText, 1)};border-bottom-color:${c.borderColor}}
.admin-main .comment-actions{border-top-color:${c.borderColor}}
.admin-main .plugin-body p,.admin-main .plugin-chip:not(.is-source){color:${c.pageText}}
.admin-body .builder-launch{border-color:${c.borderColor};border-left-color:${c.accentColor}}

/* Buttons & links */
.cell a,.tool-link,.welcome-link,.admin-main .linklike,.plugin-actions a,.plugin-meta a{color:${c.linkColor}}
.admin-main .button:not(.secondary),.admin-main .primary{background:${c.accentColor};color:${c.buttonText}}
.admin-main .button:not(.secondary):hover,.admin-main .primary:hover{background:color-mix(in srgb,${c.accentColor} 85%,#000)}
.admin-main .secondary,.admin-main .button.secondary:hover{background:${c.panelBg};color:${c.linkColor};border-color:${c.linkColor}}
.admin-main .button.secondary:hover{background:${soft(c.linkColor, 10)}}
.admin-main .comment-tab.is-active,.admin-main .plugin-tab.is-active{background:${c.accentColor};border-color:${c.accentColor};color:${c.buttonText}}
.toast,.admin-body .builder-topbar,.nvb-dialog .nvb-topbar{background:${c.toolbarBg};color:${c.toolbarText}}
.nvb-dialog .nvb-message,.nvb-dialog .nvb-topbar-close{color:${c.toolbarText}}

/* Sidebar menu */
.sidebar{background:${c.sidebarBg};color:${c.sidebarText}}
.admin-brand,.font-sample-menu{color:${c.sidebarText}}
.admin-brand::before,.admin-brand:hover::before{background-color:${c.sidebarActive}}
.admin-nav a{color:${soft(c.sidebarText, 88)}}
.admin-nav a:hover{background:${c.sidebarHoverBg};color:${c.sidebarHoverText}}
.admin-nav a.active,.admin-nav a.active:hover{background:${c.sidebarActiveBg};color:${c.sidebarActiveText};box-shadow:inset 3px 0 ${c.sidebarActive}}
.nav-section,.admin-nav .nav-section{color:${c.sidebarHeading}}
.admin-nav .nav-section:hover{color:${c.sidebarHoverText}}
.sidebar .admin-nav{scrollbar-color:${soft(c.sidebarText, 35)} transparent}
.sidebar .logout{border-top-color:${soft(c.sidebarText, 15)}}
.nrx-rail-toggle{background:${soft(c.sidebarText, 10)};color:${c.sidebarText}}
.nrx-rail-toggle:hover{background:${c.sidebarHoverBg};color:${c.sidebarHoverText}}
.logout button{color:${soft(c.sidebarText, 75)}}
.nrx-nav-toggle{background:${c.sidebarBg};color:${c.sidebarText}}
.admin-brand.has-logo::before{display:none}
.admin-logo{display:block;max-height:40px;max-width:180px;width:auto;object-fit:contain}
.nrx-rail .admin-logo{max-width:44px;max-height:32px}

/* Top toolbar */
.cms-toolbar{background:${c.toolbarBg};color:${c.toolbarText}}
.toolbar-label{color:${soft(c.toolbarText, 70)}}
.toolbar-user{border-left-color:${soft(c.toolbarText, 25)}}

/* Login screen */
.login-body{background:${loginBackground}}
.login-card{background:${c.loginCardBg};color:${c.loginText};width:min(${c.loginCardWidth}px,calc(100% - 32px));border-color:${c.loginCardBorder};border-radius:${c.loginCardRadius}px;box-shadow:${loginShadow};margin:24px 0}
@media(min-width:901px){.login-body{justify-items:${c.loginPosition};padding:0 8vw}}
.login-card h1{color:${c.loginHeading}}
.login-card h1,.login-card .muted{text-align:${c.loginAlign}}
.login-footer{margin:18px 0 0;text-align:center;font-size:${size - 1}px;overflow-wrap:anywhere}
.login-card label{color:${c.loginText}}
.login-card input{background:${c.loginInputBg};color:${c.loginInputText};border-color:${c.loginInputBorder};border-radius:${c.loginFieldRadius}px}
.login-body .primary{background:${c.loginButtonBg};color:${c.loginButtonText};border-radius:${c.loginButtonRadius}px;padding:${loginButtonPadding};align-self:${{ full: "stretch", left: "flex-start", center: "center", right: "flex-end" }[c.loginButtonWidth]}}
.login-body .primary:hover,.login-body .primary:focus-visible{background:${c.loginButtonHover}}
.login-card .muted,.login-card .back-link,.login-footer{color:${soft(c.loginText, 65)}}
.login-logo{display:flex;align-items:center;justify-content:center;gap:12px;color:${c.loginHeading}}
.login-logo img{max-height:${c.loginLogoSize}px;max-width:100%;width:auto;object-fit:contain}

/* Dashboard widgets */
.dashboard-page .admin-main .stat,.dashboard-page .admin-main .panel{background-color:${c.widgetBg}}
.dashboard-page .stat{background:${c.widgetBg};color:${c.widgetText};border-color:${soft(c.widgetText, 12)}}
.dashboard-page .stat span{color:${soft(c.widgetText, 65)}}
.dashboard-page .stat strong{color:${c.widgetAccent}}
.dashboard-page .panel{background:${c.widgetBg};color:${c.widgetText};border-color:${soft(c.widgetText, 12)}}
.dashboard-page .admin-main .panel h2,.dashboard-page .admin-main .panel h3{color:${c.widgetText}}
.dashboard-page .admin-main .welcome-panel h2{color:${c.welcomeText}}
.dashboard-page .panel .muted{color:${soft(c.widgetText, 65)}}
.dashboard-page .panel-head a,.dashboard-page .tool-link{color:${c.widgetAccent}}
.dashboard-page .welcome-panel{background:${c.welcomeBg};color:${c.welcomeText};border-left-color:${c.widgetAccent}}
.dashboard-page .welcome-panel .kicker,.dashboard-page .welcome-link{color:${c.widgetAccent}}
.dashboard-page .welcome-panel p:not(.kicker){color:${soft(c.welcomeText, 72)}}
`;
}
