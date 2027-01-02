// dsh-upgrade-center Client half: "Upgrades" tab inside Plugins page.
// Uses @deepseek-ai/dsh-client-ui-primitives and --dsw-* theme tokens so layout,
// cards, tags, switches, pills, and modals align with Installed / Discover / Connectors.
window.__ModuleLoader__.load({
  id: 'dsh-upgrade-center',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    var React = require('react')
    var ui = require('@deepseek-ai/dsh-client-ui-primitives')

    var NS = 'dsh-upgrade-center'
    var TAB_ID = 'upgrade-center'
    var STYLE_ID = 'dsh-upgrade-center-styles'
    var PAGE_BOOT_TIME_MS = typeof performance !== 'undefined' && typeof performance.timeOrigin === 'number'
      ? Math.floor(performance.timeOrigin)
      : Date.now()

    var CSS_TEXT = [
      '.dshUcRoot {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 20px;',
      '  min-width: 0;',
      '  color: var(--dsw-alias-label-primary);',
      '}',
      '.dshUcToolbar {',
      '  display: flex;',
      '  flex-wrap: wrap;',
      '  align-items: center;',
      '  gap: 8px 12px;',
      '}',
      '.dshUcSearch {',
      '  flex: 1 1 180px;',
      '  min-width: 140px;',
      '  max-width: 260px;',
      '}',
      '.dshUcStatus {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 6px;',
      '  font-size: 12px;',
      '  line-height: 18px;',
      '  color: var(--dsw-alias-label-tertiary);',
      '  font-variant-numeric: tabular-nums;',
      '}',
      '.dshUcToolbarActions {',
      '  display: flex;',
      '  flex-wrap: wrap;',
      '  align-items: center;',
      '  justify-content: flex-end;',
      '  gap: 8px;',
      '  margin-inline-start: auto;',
      '}',
      '.dshUcFilters {',
      '  display: flex;',
      '  flex-wrap: wrap;',
      '  align-items: center;',
      '  gap: 6px;',
      '}',
      '.dshUcBanner {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 10px;',
      '  padding: 10px 14px;',
      '  border-radius: var(--dsw-radius-lg);',
      '  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 26%, transparent);',
      '  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent);',
      '  font-size: 13px;',
      '  line-height: 18px;',
      '  color: var(--dsw-alias-label-primary);',
      '}',
      '.dshUcBanner[data-tone="error"] {',
      '  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 26%, transparent);',
      '  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);',
      '}',
      '.dshUcBannerIcon {',
      '  flex: none;',
      '  color: var(--dsw-alias-state-warn-primary);',
      '  display: inline-flex;',
      '}',
      '.dshUcBanner[data-tone="error"] .dshUcBannerIcon {',
      '  color: var(--dsw-alias-state-error-primary);',
      '}',
      '.dshUcBannerText {',
      '  flex: 1;',
      '  min-width: 0;',
      '}',
      '.dshUcBannerActions {',
      '  display: inline-flex;',
      '  flex: none;',
      '  align-items: center;',
      '  gap: 6px;',
      '}',
      '.dshUcGroup {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 8px;',
      '}',
      '.dshUcGroupHead {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 8px;',
      '}',
      '.dshUcGroupTitle {',
      '  margin: 0;',
      '  font-size: 14px;',
      '  line-height: 22px;',
      '  font-weight: 500;',
      '  color: var(--dsw-alias-label-primary);',
      '}',
      '.dshUcGroupMeta {',
      '  font-size: 12px;',
      '  line-height: 18px;',
      '  color: var(--dsw-alias-label-tertiary);',
      '  font-variant-numeric: tabular-nums;',
      '}',
      '.dshUcGroupToggle {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 6px;',
      '  padding: 2px 6px;',
      '  margin-inline-start: -6px;',
      '  border: 0;',
      '  border-radius: var(--dsw-radius-sm);',
      '  background: transparent;',
      '  color: var(--dsw-alias-label-secondary);',
      '  font: inherit;',
      '  font-size: 14px;',
      '  line-height: 22px;',
      '  font-weight: 500;',
      '  cursor: pointer;',
      '}',
      '@media (hover: hover) {',
      '  .dshUcGroupToggle:hover {',
      '    background: var(--dsw-alias-interactive-bg-hover);',
      '    color: var(--dsw-alias-label-primary);',
      '  }',
      '}',
      '.dshUcCards {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 2px;',
      '  margin: 0;',
      '  padding: 0;',
      '  list-style: none;',
      '}',
      '.dshUcCard {',
      '  position: relative;',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 14px;',
      '  margin: 0 -8px;',
      '  padding: 8px;',
      '  border-radius: var(--dsw-radius-xl);',
      '}',
      '.dshUcCard:active {',
      '  background: var(--dsw-alias-interactive-bg-active);',
      '}',
      '@media (hover: hover) {',
      '  .dshUcCard:hover {',
      '    background: var(--dsw-alias-interactive-bg-hover);',
      '  }',
      '}',
      '.dshUcIcon {',
      '  display: inline-flex;',
      '  flex: none;',
      '  align-items: center;',
      '  justify-content: center;',
      '  width: 48px;',
      '  height: 48px;',
      '  border: 0.5px solid var(--dsw-alias-border-l3);',
      '  border-radius: var(--dsw-radius-lg);',
      '  color: var(--dsw-alias-label-secondary);',
      '  overflow: hidden;',
      '}',
      '.dshUcIconImg {',
      '  display: block;',
      '  object-fit: contain;',
      '}',
      '.dshUcMain {',
      '  display: flex;',
      '  flex: 1;',
      '  flex-direction: column;',
      '  gap: 2px;',
      '  min-width: 0;',
      '}',
      '.dshUcTitleRow {',
      '  display: flex;',
      '  flex-wrap: wrap;',
      '  align-items: center;',
      '  gap: 8px;',
      '  min-width: 0;',
      '}',
      'button.dshUcCardOpen {',
      '  cursor: pointer;',
      '}',
      '.dshUcCardOpen {',
      '  max-width: 100%;',
      '  padding: 0;',
      '  border: 0;',
      '  background: transparent;',
      '  color: inherit;',
      '  font: inherit;',
      '  font-size: 14px;',
      '  line-height: 20px;',
      '  font-weight: 500;',
      '  text-align: left;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '  white-space: nowrap;',
      '}',
      '.dshUcTipTarget {',
      '  display: inline-flex;',
      '  align-items: center;',
      '}',
      'button.dshUcCardOpen::after {',
      '  content: "";',
      '  position: absolute;',
      '  inset: 0;',
      '  border-radius: var(--dsw-radius-xl);',
      '}',
      'button.dshUcCardOpen:focus-visible {',
      '  outline: none;',
      '}',
      'button.dshUcCardOpen:focus-visible::after {',
      '  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));',
      '  outline-offset: 2px;',
      '}',
      '.dshUcTag {',
      '  height: 18px;',
      '  padding: 0 7px;',
      '  font-size: 10px;',
      '  line-height: 1;',
      '}',
      '.dshUcDesc {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 6px;',
      '  min-width: 0;',
      '  font-size: 13px;',
      '  line-height: 18px;',
      '  color: var(--dsw-alias-label-tertiary);',
      '}',
      '.dshUcDescText {',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '  white-space: nowrap;',
      '  min-width: 0;',
      '}',
      '.dshUcVer {',
      '  flex: none;',
      '  font-family: var(--ds-font-family-code);',
      '  font-size: 12px;',
      '  line-height: 18px;',
      '  font-variant-numeric: tabular-nums;',
      '  color: var(--dsw-alias-label-secondary);',
      '}',
      '.dshUcCardEnd {',
      '  position: relative;',
      '  z-index: 1;',
      '  display: inline-flex;',
      '  flex: none;',
      '  align-items: center;',
      '  gap: 10px;',
      '}',
      '.dshUcUpdating {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 6px;',
      '  font-size: 12px;',
      '  line-height: 18px;',
      '  color: var(--dsw-alias-label-secondary);',
      '}',
      '.dshUcEmpty {',
      '  display: flex;',
      '  flex-direction: column;',
      '  align-items: center;',
      '  gap: 8px;',
      '  padding: 48px 0;',
      '  text-align: center;',
      '  color: var(--dsw-alias-label-tertiary);',
      '  font-size: 13px;',
      '}',
      '.dshUcEmptyTitle {',
      '  margin: 6px 0 0;',
      '  font-size: 14px;',
      '  line-height: 20px;',
      '  font-weight: 500;',
      '  color: var(--dsw-alias-label-primary);',
      '}',
      '.dshUcModalBody {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 14px;',
      '}',
      '.dshUcModalVersions {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: center;',
      '  gap: 14px;',
      '  padding: 16px;',
      '  border-radius: var(--dsw-radius-md);',
      '  background: var(--dsw-alias-bg-module-platform);',
      '  font-family: var(--ds-font-family-code);',
      '  font-size: 15px;',
      '  font-variant-numeric: tabular-nums;',
      '}',
      '.dshUcModalWarn {',
      '  display: flex;',
      '  align-items: flex-start;',
      '  gap: 8px;',
      '  padding: 10px 12px;',
      '  border-radius: var(--dsw-radius-md);',
      '  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);',
      '  font-size: 12.5px;',
      '  line-height: 18px;',
      '  color: var(--dsw-alias-label-secondary);',
      '}',
      '.dshUcModalWarnIcon {',
      '  flex: none;',
      '  margin-top: 2px;',
      '  color: var(--dsw-alias-state-warn-primary);',
      '}',
      '.dshUcHistoryList {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 4px;',
      '  margin: 0;',
      '  padding: 0;',
      '  list-style: none;',
      '}',
      '.dshUcHistoryRow {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 10px;',
      '  padding: 6px 8px;',
      '  margin: 0 -8px;',
      '  border-radius: var(--dsw-radius-md);',
      '  font-size: 12.5px;',
      '  line-height: 18px;',
      '  color: var(--dsw-alias-label-secondary);',
      '}',
      '.dshUcHistoryMeta {',
      '  margin-inline-start: auto;',
      '  font-size: 11.5px;',
      '  color: var(--dsw-alias-label-tertiary);',
      '  font-variant-numeric: tabular-nums;',
      '}',
    ].join('\n')

    function injectStyles() {
      if (typeof document === 'undefined') return function () {}
      var existing = document.getElementById(STYLE_ID)
      if (!existing) {
        var el = document.createElement('style')
        el.id = STYLE_ID
        el.textContent = CSS_TEXT
        var parent = document.head || document.documentElement
        if (parent) parent.appendChild(el)
        return function () { if (el.parentNode) el.parentNode.removeChild(el) }
      }
      existing.textContent = CSS_TEXT
      return function () {}
    }

    function formatTime(iso) {
      if (!iso) return ''
      var d = new Date(iso)
      if (!Number.isFinite(d.getTime())) return ''
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
    }

    function phaseText(phase, t) {
      switch (phase) {
        case 'checking': return t('phaseChecking')
        case 'downloading': return t('phaseDownloading')
        case 'backing-up': return t('phaseBackingUp')
        case 'replacing': return t('phaseReplacing')
        case 'reloading': return t('phaseReloading')
        case 'rolling-back': return t('phaseRollingBack')
        case 'installing': return t('phaseInstalling')
        default: return t('phaseUpdating')
      }
    }

    function blockedReasonText(item, t) {
      switch (item.autoBlockedReason) {
        case 'has-local-patch': return t('reasonLocalPatch')
        case 'major-bump': return t('reasonMajorBump')
        case 'deps-changed': return t('reasonDepsChanged')
        case 'incompatible': return item.incompatible || t('reasonIncompatible')
        case 'previously-failed': return t('reasonFailedVersion')
        case 'installation': return t('reasonHostManaged', { latest: item.latest || '?' })
        case 'git': return t('kindGit')
        default: return ''
      }
    }

    function isSafeOneClickItem(item) {
      if (item.status !== 'outdated') return false
      if (item.kind === 'git' || item.incompatible) return false
      if (item.autoBlockedReason) return false
      if (item.hasLocalPatch || item.failedVersion) return false
      if (item.kind !== 'registry' && item.depsChanged) return false
      return true
    }

    function PackageIcon(props) {
      var [failed, setFailed] = React.useState(false)
      if (!props.hasIcon || failed) {
        return React.createElement(ui.PluginArtworkDefault, { size: 36 })
      }
      return React.createElement('img', {
        className: 'dshUcIconImg',
        src: '/api/upgrade-center/icon?name=' + encodeURIComponent(props.name),
        width: 36,
        height: 36,
        alt: '',
        loading: 'lazy',
        onError: function () { setFailed(true) },
      })
    }

    function PluginRow(props) {
      var item = props.item
      var t = props.t
      var activeTask = props.activeTask
      var isUpdatingThis = (activeTask && (activeTask.currentName === item.name || activeTask.target === item.name))
        || props.pendingName === item.name
      var canOpen = typeof props.openPackage === 'function'

      var tags = []
      if (item.status === 'outdated') {
        if (item.autoEligible) {
          tags.push(React.createElement(ui.Tag, { key: 'auto', className: 'dshUcTag', tone: 'success' }, t('tagAuto')))
        } else if (item.hasLocalPatch) {
          tags.push(React.createElement(ui.Tag, { key: 'patch', className: 'dshUcTag', tone: 'warning' }, t('tagLocalPatch')))
        } else {
          tags.push(React.createElement(ui.Tag, { key: 'manual', className: 'dshUcTag', tone: 'warning' }, t('tagManual')))
        }
        if (item.majorBump) {
          tags.push(React.createElement(ui.Tag, { key: 'major', className: 'dshUcTag', tone: 'info' }, t('tagMajor')))
        }
        if (item.failedVersion) {
          tags.push(React.createElement(ui.Tag, { key: 'fail', className: 'dshUcTag', tone: 'danger' }, t('tagPrevFailed')))
        }
        if (item.deprecated) {
          tags.push(React.createElement(ui.Tag, { key: 'dep', className: 'dshUcTag', tone: 'warning' }, t('deprecated')))
        }
      } else if (item.status === 'current' && item.installed) {
        tags.push(React.createElement(ui.Tag, { key: 'ver', className: 'dshUcTag', tone: 'neutral' }, 'v' + item.installed))
        if (item.autoConfigured) {
          tags.push(React.createElement(ui.Tag, { key: 'auto', className: 'dshUcTag', tone: 'info' }, t('tagAutoOn')))
        }
      } else if (item.status === 'bundled') {
        tags.push(React.createElement(ui.Tag, { key: 'host', className: 'dshUcTag', tone: 'info' }, t('tagHostManaged')))
      } else if (item.status === 'unpublished') {
        tags.push(React.createElement(ui.Tag, { key: 'local', className: 'dshUcTag', tone: 'quiet' }, t('notPublished')))
      } else if (item.status === 'error') {
        tags.push(React.createElement(ui.Tag, { key: 'err', className: 'dshUcTag', tone: 'danger' }, t('checkFailed')))
      }

      if (item.enabled === false) {
        tags.push(React.createElement(ui.Tag, { key: 'off', className: 'dshUcTag', tone: 'neutral' }, t('notEnabled')))
      }

      var versionLine = item.status === 'outdated'
        ? (item.installed || '?') + ' → ' + (item.latest || '?')
        : (item.installed || '')

      var noteParts = []
      if (item.title !== item.name) noteParts.push(item.name)
      var blockedNote = blockedReasonText(item, t)
      if ((item.status === 'outdated' || item.status === 'bundled') && blockedNote) noteParts.push(blockedNote)
      else if (item.status === 'outdated' && item.autoEligible && props.idle && !props.idle.idle) {
        noteParts.push(t('waitingIdle'))
      } else if (item.description) {
        noteParts.push(item.description)
      }
      if (item.reason) noteParts.push(item.reason)
      var descLine = noteParts.join(' · ')

      var switchTooltip = item.hasLocalPatch
        ? t('switchBlockedLocalPatch')
        : item.kind === 'git'
          ? t('switchBlockedGit')
          : item.status === 'unpublished'
            ? t('switchBlockedLocal')
            : item.autoConfigured
              ? t('switchEnabledHint')
              : t('switchDisabledHint')

      var endControls = []
      if (item.lastBackup && !isUpdatingThis && item.status !== 'bundled') {
        endControls.push(
          React.createElement(ui.Tooltip, { key: 'rb-tip', label: t('rollbackTo', { version: item.lastBackup.from }), side: 'top', delayMs: 350, portal: true },
            React.createElement(ui.Button, {
              variant: 'ghost',
              size: 'sm',
              disabled: props.busy,
              onClick: function () { props.onAskRollback(item) },
            }, t('rollback'))
          )
        )
      }

      if (isUpdatingThis) {
        endControls.push(
          React.createElement('span', { key: 'prog', className: 'dshUcUpdating', role: 'status' },
            React.createElement(ui.StateDot, { state: 'ongoing', size: 13 }),
            React.createElement('span', null, phaseText(activeTask ? activeTask.phase : 'updating', t))
          )
        )
      } else if (item.status === 'outdated') {
        if (item.kind === 'git') {
          endControls.push(
            React.createElement(ui.Button, {
              key: 'git-btn',
              variant: 'outline',
              size: 'sm',
              disabled: props.busy || !canOpen,
              onClick: function () { if (canOpen) props.openPackage(item.name) },
            }, t('openToUpdate'))
          )
        } else {
          endControls.push(
            React.createElement(ui.Button, {
              key: 'upd-btn',
              variant: 'outline',
              size: 'sm',
              disabled: props.busy,
              'aria-label': t('updateLabel', { name: item.title }),
              onClick: function () { props.onUpdateClick(item) },
            }, t('update'))
          )
        }
      }

      if (item.status !== 'unpublished' && item.status !== 'bundled' && item.kind !== 'git') {
        endControls.push(
          React.createElement(ui.Tooltip, { key: 'sw-tip', label: switchTooltip, side: 'top', delayMs: 350, portal: true },
            React.createElement('span', { className: 'dshUcTipTarget' },
              React.createElement(ui.Switch, {
                checked: Boolean(item.autoConfigured),
                disabled: props.busy || !item.canAutoToggle,
                label: t('autoToggleLabel', { name: item.title }),
                onChange: function (next) { props.onToggleAuto(item, next) },
              })
            )
          )
        )
      }

      return React.createElement('li', { className: 'dshUcCard', 'data-upgrade-package': item.name },
        React.createElement('span', { className: 'dshUcIcon', 'aria-hidden': 'true' },
          React.createElement(PackageIcon, { name: item.name, hasIcon: item.hasIcon })
        ),
        React.createElement('div', { className: 'dshUcMain' },
          React.createElement('div', { className: 'dshUcTitleRow' },
            canOpen
              ? React.createElement('button', {
                  type: 'button',
                  className: 'dshUcCardOpen',
                  onClick: function () { props.openPackage(item.name) },
                }, item.title || item.name)
              : React.createElement('span', { className: 'dshUcCardOpen' }, item.title || item.name),
            tags
          ),
          React.createElement('div', { className: 'dshUcDesc' },
            versionLine ? React.createElement('span', { className: 'dshUcVer' }, versionLine) : null,
            descLine ? React.createElement('span', { className: 'dshUcDescText' }, (versionLine ? '· ' : '') + descLine) : null
          )
        ),
        React.createElement('div', { className: 'dshUcCardEnd' }, endControls)
      )
    }

    function ConfirmModal(props) {
      var pending = props.pending
      var t = props.t
      if (!pending) return null

      var item = pending.item
      if (pending.kind === 'rollback') {
        return React.createElement(ui.Modal, {
          open: true,
          onClose: props.onClose,
          title: t('confirmRollbackTitle', { name: item.title }),
          closeLabel: t('close'),
          description: t('confirmRollbackDesc'),
          footer: React.createElement(React.Fragment, null,
            React.createElement(ui.Button, { variant: 'outline', onClick: props.onClose }, t('cancel')),
            React.createElement(ui.Button, { variant: 'primary', onClick: props.onConfirm }, t('confirmRollbackBtn'))
          ),
        },
          React.createElement('div', { className: 'dshUcModalBody' },
            React.createElement('div', { className: 'dshUcModalVersions' },
              React.createElement('span', null, item.installed || '?'),
              React.createElement('span', null, '→'),
              React.createElement('strong', null, item.lastBackup ? item.lastBackup.from : '?')
            )
          )
        )
      }

      var warnings = []
      if (item.hasLocalPatch) warnings.push(t('warnLocalPatch'))
      if (item.majorBump) warnings.push(t('warnMajorBump'))
      if (item.depsChanged) warnings.push(t('warnDepsChanged'))
      if (item.incompatible) warnings.push(t('warnIncompatible', { reason: item.incompatible }))
      if (item.failedVersion) warnings.push(t('warnPrevFailed', { reason: item.failedVersion.reason || '' }))

      return React.createElement(ui.Modal, {
        open: true,
        onClose: props.onClose,
        tone: 'warning',
        title: t('confirmUpdateTitle', { name: item.title }),
        closeLabel: t('close'),
        footer: React.createElement(React.Fragment, null,
          React.createElement(ui.Button, { variant: 'outline', onClick: props.onClose }, t('cancel')),
          React.createElement(ui.Button, { variant: 'primary', onClick: props.onConfirm }, t('backupAndUpdate'))
        ),
      },
        React.createElement('div', { className: 'dshUcModalBody' },
          React.createElement('div', { className: 'dshUcModalVersions' },
            React.createElement('span', null, item.installed || '?'),
            React.createElement('span', null, '→'),
            React.createElement('strong', null, item.latest || '?')
          ),
          warnings.map(function (msg, idx) {
            return React.createElement('div', { key: idx, className: 'dshUcModalWarn', role: 'note' },
              React.createElement('span', { className: 'dshUcModalWarnIcon', 'aria-hidden': 'true' },
                React.createElement(ui.IconWarningOutlineRegular, { size: 15 })
              ),
              React.createElement('span', null, msg)
            )
          })
        )
      )
    }

    function UpgradeTab(props) {
      var t = props.t
      var openPackage = props.openPackage
      var [data, setData] = React.useState(null)
      var [loading, setLoading] = React.useState(false)
      var [mutating, setMutating] = React.useState(false)
      var [error, setError] = React.useState(null)
      var [filter, setFilter] = React.useState('all')
      var [query, setQuery] = React.useState('')
      var [othersOpen, setOthersOpen] = React.useState(false)
      var [historyOpen, setHistoryOpen] = React.useState(false)
      var [confirmPending, setConfirmPending] = React.useState(null)
      var [pendingName, setPendingName] = React.useState(null)
      var [toast, setToast] = React.useState(null)
      var toastSeqRef = React.useRef(0)
      var reqSeqRef = React.useRef(0)

      function pushToast(text, isError) {
        toastSeqRef.current += 1
        setToast({ seq: toastSeqRef.current, text: text, isError: Boolean(isError) })
      }

      function applySnapshotData(json) {
        setData(json)
        if (json && json.summary && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          try {
            window.dispatchEvent(new CustomEvent('dsh:upgrade-center-summary', { detail: json.summary }))
          } catch {}
        }
      }

      function fetchState(refresh, opts) {
        var silent = Boolean(opts && opts.silent)
        reqSeqRef.current += 1
        var seq = reqSeqRef.current
        if (!silent) {
          setLoading(true)
          setError(null)
        }
        return fetch(refresh ? '/api/upgrade-center?refresh=1' : '/api/upgrade-center', {
          headers: { accept: 'application/json' },
        })
          .then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status)
            return r.json()
          })
          .then(function (json) {
            if (seq === reqSeqRef.current) applySnapshotData(json)
          })
          .catch(function (err) {
            if (!silent && seq === reqSeqRef.current) setError(String((err && err.message) || err))
          })
          .finally(function () {
            if (!silent) setLoading(false)
          })
      }

      function postJson(path, body) {
        reqSeqRef.current += 1
        var seq = reqSeqRef.current
        setMutating(true)
        setError(null)
        return fetch('/api/upgrade-center' + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body || {}),
        })
          .then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status)
            return r.json()
          })
          .then(function (json) {
            reqSeqRef.current += 1
            if (seq <= reqSeqRef.current) applySnapshotData(json)
            return json
          })
          .catch(function (err) {
            var msg = String((err && err.message) || err)
            setError(msg)
            pushToast(t('requestFailed') + ': ' + msg, true)
            return null
          })
          .finally(function () { setMutating(false) })
      }

      React.useEffect(function () { void fetchState(false) }, [])

      var taskActive = Boolean(data && data.activeTask)
      React.useEffect(function () {
        if (!taskActive && !mutating) return
        var timer = setInterval(function () { void fetchState(false, { silent: true }) }, 900)
        return function () { clearInterval(timer) }
      }, [taskActive, mutating])

      var items = Array.isArray(data && data.items) ? data.items : []
      var summary = (data && data.summary) || { total: items.length, outdated: 0, auto: 0, manual: 0, autoConfigured: 0, errors: 0, unpublished: 0 }
      var idle = data && data.idle
      var activeTask = data && data.activeTask
      var busy = loading || mutating || Boolean(activeTask)

      var normalizedQuery = query.trim().toLowerCase()
      var filtered = items.filter(function (item) {
        if (filter === 'outdated' && item.status !== 'outdated') return false
        if (filter === 'manual' && !item.manualRequired) return false
        if (filter === 'auto' && !item.autoConfigured) return false
        if (filter === 'current' && item.status !== 'current') return false
        if (normalizedQuery) {
          var hay = ((item.title || '') + ' ' + (item.name || '') + ' ' + (item.description || '')).toLowerCase()
          if (hay.indexOf(normalizedQuery) < 0) return false
        }
        return true
      })

      var outdatedList = filtered.filter(function (item) { return item.status === 'outdated' })
      var otherList = filtered.filter(function (item) { return item.status !== 'outdated' })
      var oneClickTargets = items.filter(isSafeOneClickItem)
      var currentCount = items.filter(function (item) { return item.status === 'current' }).length

      var staleClients = Array.isArray(data && data.updatedClients)
        ? data.updatedClients.filter(function (c) { return (c.atMs || 0) > PAGE_BOOT_TIME_MS })
        : []

      function handleToggleAuto(item, next) {
        void postJson('/policy', { name: item.name, autoUpdate: next }).then(function (res) {
          if (res && res.ok !== false) {
            pushToast(next ? t('autoEnabledToast', { name: item.title }) : t('autoDisabledToast', { name: item.title }), false)
          }
        })
      }

      function executeUpdate(item, force) {
        setPendingName(item.name)
        void postJson('/update', { name: item.name, force: Boolean(force) }).then(function (res) {
          var out = res && res.lastResult
          if (!out) return
          if (out.ok) {
            pushToast(t('updateSuccessToast', { name: item.title, to: out.to }), false)
          } else {
            pushToast(out.rolledBack
              ? t('updateRolledBackToast', { name: item.title, reason: out.reason || '' })
              : t('updateFailedToast', { name: item.title, reason: out.reason || '' }), true)
          }
        }).finally(function () { setPendingName(null) })
      }

      function handleUpdateClick(item) {
        if (item.hasLocalPatch || (item.kind !== 'registry' && item.depsChanged) || item.failedVersion || item.incompatible) {
          setConfirmPending({ kind: 'update', item: item })
          return
        }
        executeUpdate(item, false)
      }

      function handleOneClickUpdateAll() {
        if (oneClickTargets.length === 0) return
        void postJson('/update-all', {}).then(function (res) {
          var batch = res && res.lastBatchResult
          if (!batch) return
          if (batch.ok) {
            pushToast(t('batchResultToast', { ok: String(batch.succeeded), fail: String(batch.failed) }), batch.failed > 0)
          }
        })
      }

      function executeRollback(item) {
        setPendingName(item.name)
        void postJson('/rollback', { name: item.name }).then(function (res) {
          var out = res && res.lastResult
          if (!out) return
          if (out.ok) pushToast(t('rollbackSuccessToast', { name: item.title, to: out.restored }), false)
          else pushToast(t('rollbackFailedToast', { reason: out.reason || '' }), true)
        }).finally(function () { setPendingName(null) })
      }

      function handleConfirmModal() {
        var pending = confirmPending
        setConfirmPending(null)
        if (!pending) return
        if (pending.kind === 'rollback') executeRollback(pending.item)
        else executeUpdate(pending.item, true)
      }

      var statusEl = null
      if (activeTask) {
        statusEl = React.createElement('span', { className: 'dshUcStatus', role: 'status' },
          React.createElement(ui.StateDot, { state: 'ongoing', size: 12 }),
          React.createElement('span', null, (activeTask.currentName || activeTask.target || '') + ' · ' + phaseText(activeTask.phase, t))
        )
      } else if (data && data.checkedAt) {
        var idleLabel = idle && !idle.idle
          ? (idle.reason === 'active-turn' ? t('idleBusyTurns', { count: String(idle.activeTurns || 1) }) : t('idleGrace'))
          : t('idleReady')
        statusEl = React.createElement('span', { className: 'dshUcStatus' },
          React.createElement(ui.StateDot, { state: idle && !idle.idle ? 'warning' : 'done', size: 7 }),
          React.createElement('span', null, t('checkedAt', { time: formatTime(data.checkedAt) }) + ' · ' + idleLabel)
        )
      }

      var oneClickLabel = mutating && (!activeTask || activeTask.kind === 'batch')
        ? t('updatingAll')
        : oneClickTargets.length > 0
          ? t('oneClickCount', { count: String(oneClickTargets.length) })
          : t('oneClick')

      var oneClickTip = oneClickTargets.length > 0
        ? t('oneClickTipReady', { count: String(oneClickTargets.length) })
        : summary.outdated > 0
          ? t('oneClickTipManualOnly')
          : t('oneClickTipNone')

      var toolbar = React.createElement('div', { className: 'dshUcToolbar' },
        React.createElement(ui.Input, {
          type: 'search',
          className: 'dshUcSearch',
          icon: React.createElement(ui.IconSearchOutlineRegular, { size: 14 }),
          value: query,
          placeholder: t('searchPlaceholder'),
          'aria-label': t('searchPlaceholder'),
          onChange: function (e) { setQuery(e.target.value) },
        }),
        statusEl,
        React.createElement('div', { className: 'dshUcToolbarActions' },
          React.createElement(ui.Button, {
            variant: 'outline',
            size: 'sm',
            disabled: busy,
            'aria-busy': loading,
            icon: loading ? React.createElement(ui.StateDot, { state: 'ongoing', size: 13 }) : React.createElement(ui.IconRefreshOutlineRegular, { size: 13 }),
            onClick: function () { void fetchState(true) },
          }, loading ? t('checking') : t('refresh')),
          React.createElement(ui.Tooltip, { label: oneClickTip, side: 'bottom', delayMs: 400, portal: true },
            React.createElement('span', { className: 'dshUcTipTarget' },
              React.createElement(ui.Button, {
                variant: 'primary',
                size: 'sm',
                disabled: busy || oneClickTargets.length === 0,
                icon: activeTask && activeTask.kind === 'batch'
                  ? React.createElement(ui.StateDot, { state: 'ongoing', size: 13 })
                  : React.createElement(ui.IconDownloadOutlineRegular, { size: 13 }),
                onClick: handleOneClickUpdateAll,
              }, oneClickLabel)
            )
          )
        )
      )

      var clientBanner = staleClients.length > 0
        ? React.createElement('div', { className: 'dshUcBanner', role: 'status' },
            React.createElement('span', { className: 'dshUcBannerIcon', 'aria-hidden': 'true' },
              React.createElement(ui.IconWarningOutlineRegular, { size: 16 })
            ),
            React.createElement('span', { className: 'dshUcBannerText' },
              t('clientRefreshBanner', { names: staleClients.map(function (c) { return c.title || c.name }).join('、') })
            ),
            React.createElement('span', { className: 'dshUcBannerActions' },
              React.createElement(ui.Button, {
                variant: 'outline',
                size: 'sm',
                onClick: function () { if (typeof window !== 'undefined') window.location.reload() },
              }, t('reloadPage')),
              React.createElement(ui.Button, {
                variant: 'ghost',
                size: 'sm',
                'aria-label': t('dismiss'),
                icon: React.createElement(ui.IconCloseOutlineRegular, { size: 13 }),
                onClick: function () { void postJson('/dismiss-refresh', { beforeMs: Date.now() }) },
              })
            )
          )
        : null

      var errorBanner = error
        ? React.createElement('div', { className: 'dshUcBanner', 'data-tone': 'error', role: 'alert' },
            React.createElement('span', { className: 'dshUcBannerIcon', 'aria-hidden': 'true' },
              React.createElement(ui.IconWarningOutlineRegular, { size: 16 })
            ),
            React.createElement('span', { className: 'dshUcBannerText' }, t('requestFailed') + ': ' + error),
            React.createElement(ui.Button, { variant: 'outline', size: 'sm', onClick: function () { void fetchState(true) } }, t('retry'))
          )
        : null

      var filters = React.createElement('div', { className: 'dshUcFilters', role: 'group', 'aria-label': t('filterLabel') },
        React.createElement(ui.Pill, { active: filter === 'all', 'aria-pressed': filter === 'all', onClick: function () { setFilter('all') } }, t('pillAll', { count: String(summary.total) })),
        React.createElement(ui.Pill, { active: filter === 'outdated', 'aria-pressed': filter === 'outdated', onClick: function () { setFilter('outdated') } }, t('pillOutdated', { count: String(summary.outdated) })),
        React.createElement(ui.Pill, { active: filter === 'manual', 'aria-pressed': filter === 'manual', onClick: function () { setFilter('manual') } }, t('pillManual', { count: String(summary.manual) })),
        React.createElement(ui.Pill, { active: filter === 'auto', 'aria-pressed': filter === 'auto', onClick: function () { setFilter('auto') } }, t('pillAuto', { count: String(summary.autoConfigured) })),
        React.createElement(ui.Pill, { active: filter === 'current', 'aria-pressed': filter === 'current', onClick: function () { setFilter('current') } }, t('pillCurrent', { count: String(currentCount) }))
      )

      var showOthers = filter !== 'all' || Boolean(normalizedQuery) || outdatedList.length === 0 || othersOpen
      var history = Array.isArray(data && data.history) ? data.history : []

      function renderRow(item) {
        return React.createElement(PluginRow, {
          key: item.name,
          item: item,
          t: t,
          busy: busy,
          idle: idle,
          activeTask: activeTask,
          pendingName: pendingName,
          openPackage: openPackage,
          onToggleAuto: handleToggleAuto,
          onUpdateClick: handleUpdateClick,
          onAskRollback: function (it) { setConfirmPending({ kind: 'rollback', item: it }) },
        })
      }

      var content = null
      if (!data && loading) {
        content = React.createElement('div', { className: 'dshUcEmpty', role: 'status' },
          React.createElement(ui.StateDot, { state: 'ongoing', size: 18 }),
          React.createElement('span', null, t('checking'))
        )
      } else if (data && data.ok === false) {
        content = React.createElement('div', { className: 'dshUcEmpty' },
          React.createElement(ui.PluginArtworkDefault, { size: 48 }),
          React.createElement('p', { className: 'dshUcEmptyTitle' }, t('scanFailed')),
          React.createElement('span', null, String(data.reason || '') + (data.detail ? ' · ' + data.detail : ''))
        )
      } else if (filtered.length === 0) {
        content = React.createElement('div', { className: 'dshUcEmpty' },
          React.createElement(ui.PluginArtworkDefault, { size: 48 }),
          React.createElement('p', { className: 'dshUcEmptyTitle' }, normalizedQuery ? t('noMatches') : t('allCurrent')),
          React.createElement('span', null, normalizedQuery ? t('noMatchesHint') : t('allCurrentHint'))
        )
      } else {
        content = React.createElement(React.Fragment, null,
          outdatedList.length > 0
            ? React.createElement('section', { className: 'dshUcGroup' },
                React.createElement('div', { className: 'dshUcGroupHead' },
                  React.createElement('h3', { className: 'dshUcGroupTitle' }, t('outdatedSection')),
                  React.createElement('span', { className: 'dshUcGroupMeta' }, t('outdatedSummaryMeta', {
                    count: String(outdatedList.length),
                    manual: String(outdatedList.filter(function (i) { return i.manualRequired }).length),
                    auto: String(outdatedList.filter(function (i) { return i.autoEligible }).length),
                  }))
                ),
                React.createElement('ul', { className: 'dshUcCards' }, outdatedList.map(renderRow))
              )
            : (filter === 'all' && !normalizedQuery
                ? React.createElement('div', { className: 'dshUcGroupHead' },
                    React.createElement(ui.StateDot, { state: 'done', size: 8 }),
                    React.createElement('span', { className: 'dshUcGroupMeta' }, t('allCurrent'))
                  )
                : null),
          otherList.length > 0
            ? React.createElement('section', { className: 'dshUcGroup' },
                React.createElement('div', { className: 'dshUcGroupHead' },
                  filter === 'all' && !normalizedQuery && outdatedList.length > 0
                    ? React.createElement('button', {
                        type: 'button',
                        className: 'dshUcGroupToggle',
                        'aria-expanded': showOthers,
                        onClick: function () { setOthersOpen(function (v) { return !v }) },
                      },
                        showOthers ? React.createElement(ui.IconChevronDownOutlineRegular, { size: 13 }) : React.createElement(ui.IconChevronRightOutlineRegular, { size: 13 }),
                        React.createElement('span', null, t('othersSection')),
                        React.createElement('span', { className: 'dshUcGroupMeta' }, String(otherList.length))
                      )
                    : React.createElement(React.Fragment, null,
                        React.createElement('h3', { className: 'dshUcGroupTitle' }, t('othersSection')),
                        React.createElement('span', { className: 'dshUcGroupMeta' }, String(otherList.length))
                      )
                ),
                showOthers
                  ? React.createElement('ul', { className: 'dshUcCards' }, otherList.map(renderRow))
                  : null
              )
            : null,
          history.length > 0 && !normalizedQuery && filter === 'all'
            ? React.createElement('section', { className: 'dshUcGroup' },
                React.createElement('div', { className: 'dshUcGroupHead' },
                  React.createElement('button', {
                    type: 'button',
                    className: 'dshUcGroupToggle',
                    'aria-expanded': historyOpen,
                    onClick: function () { setHistoryOpen(function (v) { return !v }) },
                  },
                    historyOpen ? React.createElement(ui.IconChevronDownOutlineRegular, { size: 13 }) : React.createElement(ui.IconChevronRightOutlineRegular, { size: 13 }),
                    React.createElement('span', null, t('historySection')),
                    React.createElement('span', { className: 'dshUcGroupMeta' }, String(history.length))
                  )
                ),
                historyOpen
                  ? React.createElement('ul', { className: 'dshUcHistoryList' },
                      history.slice(0, 12).map(function (rec, idx) {
                        var st = rec.ok ? (rec.mode === 'rollback' ? 'warning' : 'done') : 'error'
                        var label = (rec.title || rec.name) + ' ' + (rec.from || '?') + ' → ' + (rec.to || '?')
                        var modeTag = rec.mode === 'auto' ? t('modeAuto') : rec.mode === 'rollback' ? t('modeRollback') : t('modeManual')
                        return React.createElement('li', { key: idx, className: 'dshUcHistoryRow' },
                          React.createElement(ui.StateDot, { state: st, size: 7 }),
                          React.createElement('span', null, label),
                          React.createElement(ui.Tag, { className: 'dshUcTag', tone: 'neutral' }, modeTag),
                          rec.rolledBack && rec.mode !== 'rollback' ? React.createElement(ui.Tag, { className: 'dshUcTag', tone: 'warning' }, t('autoRolledBack')) : null,
                          rec.reason ? React.createElement('span', { className: 'dshUcDescText' }, rec.reason) : null,
                          React.createElement('span', { className: 'dshUcHistoryMeta' }, formatTime(rec.at))
                        )
                      })
                    )
                  : null
              )
            : null
        )
      }

      return React.createElement('div', { className: 'dshUcRoot', 'data-plugin-tab': 'upgrade-center' },
        toolbar,
        errorBanner,
        clientBanner,
        filters,
        content,
        React.createElement(ConfirmModal, {
          pending: confirmPending,
          t: t,
          onClose: function () { setConfirmPending(null) },
          onConfirm: handleConfirmModal,
        }),
        toast
          ? React.createElement(ui.Toast, {
              key: toast.seq,
              text: toast.text,
              tone: toast.isError ? undefined : 'success',
              icon: toast.isError
                ? React.createElement(ui.IconWarningOutlineRegular, { size: 15 })
                : undefined,
              holdMs: 3600,
              onDone: function () { setToast(null) },
            })
          : null
      )
    }

    var dictionaries = {
      zh: {
        language: 'zh',
        tabTitle: '升级',
        title: '升级中心',
        searchPlaceholder: '筛选插件名称或包名',
        refresh: '重新检查',
        checking: '检查中…',
        retry: '重试',
        close: '关闭',
        cancel: '取消',
        dismiss: '忽略',
        checkedAt: '上次检查 {time}',
        idleReady: '空闲（可自动更新）',
        idleBusyTurns: '{count} 个对话运行中，自动更新已暂缓',
        idleGrace: '刚结束对话，等待空闲缓冲',
        oneClick: '一键更新',
        oneClickCount: '一键更新 ({count})',
        updatingAll: '更新中…',
        oneClickTipReady: '按顺序更新 {count} 个可安全升级的插件（自动跳过含本地补丁、依赖变更或曾失败的插件）',
        oneClickTipManualOnly: '当前待更新插件含本地补丁、依赖变更或历史失败等需确认项，请逐个点击「更新」',
        oneClickTipNone: '暂无需要一键更新的插件',
        filterLabel: '升级状态筛选',
        pillAll: '全部 {count}',
        pillOutdated: '待更新 {count}',
        pillManual: '需手动 {count}',
        pillAuto: '自动更新 {count}',
        pillCurrent: '已最新 {count}',
        outdatedSection: '待更新',
        outdatedSummaryMeta: '{count} 个有新版本（自动 {auto} · 需手动 {manual}）',
        othersSection: '其余插件',
        historySection: '最近更新记录',
        allCurrent: '全部插件已是最新',
        allCurrentHint: '已开启自动更新的插件会在对话空闲时自动跟踪上游版本，包括跨大版本升级。',
        noMatches: '没有匹配的插件',
        noMatchesHint: '试试清空筛选关键词或切换上方分类胶囊。',
        tagAuto: '自动',
        tagAutoOn: '自动更新',
        tagManual: '需手动',
        tagLocalPatch: '含本地补丁',
        tagPrevFailed: '上次失败',
        tagMajor: '跨大版本',
        tagHostManaged: '随宿主更新',
        notEnabled: '未启用',
        checkFailed: '检查失败',
        notPublished: '本地包',
        deprecated: '已弃用',
        kindGit: 'Git 来源',
        waitingIdle: '等待空闲自动更新',
        reasonLocalPatch: '含 LOCAL-PATCH.md，需手动确认',
        reasonMajorBump: '跨大版本升级',
        reasonDepsChanged: '依赖项有变化，需手动确认',
        reasonIncompatible: '环境或版本不兼容',
        reasonFailedVersion: '该版本上次更新失败，已暂停自动更新',
        reasonHostManaged: '由 DSH 安装提供，随宿主更新（npm 最新 {latest}）',
        update: '更新',
        updateLabel: '更新 {name}',
        openToUpdate: '查看',
        rollback: '回滚',
        rollbackTo: '回滚到备份版本 {version}',
        autoToggleLabel: '为 {name} 开启空闲时自动更新',
        switchBlockedLocalPatch: '此插件含本地补丁（LOCAL-PATCH.md），已锁定为仅手动更新',
        switchBlockedGit: 'Git 来源插件请前往插件详情页更新',
        switchBlockedLocal: '本地自建包未发布到 npm，无需自动更新',
        switchEnabledHint: '已开启：检测到新版本（含大版本）且全会话空闲时会自动更新并做健康检查，失败自动回滚',
        switchDisabledHint: '未开启：仅提示有新版本，点击开启后可在空闲时自动更新',
        phaseChecking: '核对元数据…',
        phaseDownloading: '下载并校验…',
        phaseBackingUp: '备份当前版本…',
        phaseReplacing: '写入替换中…',
        phaseReloading: '等待热重载…',
        phaseRollingBack: '健康检查未过，正在回滚…',
        phaseInstalling: '正在更新…',
        phaseUpdating: '更新中…',
        clientRefreshBanner: '{names} 的前端代码已更新，刷新页面后即可生效。',
        reloadPage: '刷新页面',
        confirmUpdateTitle: '确认更新 {name}',
        backupAndUpdate: '备份并更新',
        warnLocalPatch: '检测到该目录存在 LOCAL-PATCH.md，直接覆盖会替换本地补丁文件。更新前会自动完整备份，如健康检查失败将自动回滚，你也可以随时一键回滚。',
        warnMajorBump: '本次升级跨越主版本号，可能存在破坏性变更。更新前会自动完整备份，健康检查失败会自动回滚。',
        warnDepsChanged: '新版 package.json 的 dependencies 发生了变化；若出现缺依赖报错，请在对应目录或 Profile 下运行 pnpm install。',
        warnIncompatible: '新版声明的运行环境与当前宿主不匹配（{reason}）。强制更新会替换文件并做健康检查，失败自动回滚。',
        warnPrevFailed: '该版本上次更新曾失败并被自动跳过（{reason}）。确认要再次尝试吗？',
        confirmRollbackTitle: '回滚 {name}',
        confirmRollbackDesc: '将从最近一次备份恢复文件并触发插件热重载。',
        confirmRollbackBtn: '确认回滚',
        autoEnabledToast: '已为 {name} 开启空闲时自动更新',
        autoDisabledToast: '已关闭 {name} 的自动更新',
        updateSuccessToast: '{name} 已更新至 {to}',
        updateRolledBackToast: '{name} 更新未通过健康检查，已自动回滚：{reason}',
        updateFailedToast: '{name} 更新失败：{reason}',
        batchResultToast: '一键更新完成：成功 {ok} 个，失败 {fail} 个',
        rollbackSuccessToast: '{name} 已回滚至 {to}',
        rollbackFailedToast: '回滚失败：{reason}',
        modeAuto: '自动',
        modeManual: '手动',
        modeRollback: '回滚',
        autoRolledBack: '已自动回滚',
        requestFailed: '请求失败',
        scanFailed: '扫描失败',
      },
      en: {
        language: 'en',
        tabTitle: 'Upgrades',
        title: 'Upgrade Center',
        searchPlaceholder: 'Filter plugins by name',
        refresh: 'Check again',
        checking: 'Checking…',
        retry: 'Retry',
        close: 'Close',
        cancel: 'Cancel',
        dismiss: 'Dismiss',
        checkedAt: 'Last check {time}',
        idleReady: 'Idle (auto-update ready)',
        idleBusyTurns: '{count} active turn(s), auto-update deferred',
        idleGrace: 'Cooling down after recent activity',
        oneClick: 'Update all',
        oneClickCount: 'Update all ({count})',
        updatingAll: 'Updating…',
        oneClickTipReady: 'Update {count} safe plugin(s) sequentially (skips local patches, dependency changes, and previously failed versions)',
        oneClickTipManualOnly: 'Pending updates contain local patches, dependency changes, or previously failed versions; click Update on individual items',
        oneClickTipNone: 'No eligible updates right now',
        filterLabel: 'Filter upgrades',
        pillAll: 'All {count}',
        pillOutdated: 'Updatable {count}',
        pillManual: 'Manual {count}',
        pillAuto: 'Auto {count}',
        pillCurrent: 'Current {count}',
        outdatedSection: 'Available updates',
        outdatedSummaryMeta: '{count} updatable (auto {auto} · manual {manual})',
        othersSection: 'Other plugins',
        historySection: 'Recent updates',
        allCurrent: 'All plugins are up to date',
        allCurrentHint: 'Auto-enabled plugins follow upstream releases, including major versions, automatically while sessions are idle.',
        noMatches: 'No matching plugins',
        noMatchesHint: 'Try clearing the filter or switching categories.',
        tagAuto: 'Auto',
        tagAutoOn: 'Auto-update',
        tagManual: 'Manual',
        tagLocalPatch: 'Local patch',
        tagPrevFailed: 'Failed before',
        tagMajor: 'Major upgrade',
        tagHostManaged: 'Shipped with DSH',
        notEnabled: 'Disabled',
        checkFailed: 'Check failed',
        notPublished: 'Local',
        deprecated: 'Deprecated',
        kindGit: 'Git',
        waitingIdle: 'Waiting for idle window',
        reasonLocalPatch: 'Contains LOCAL-PATCH.md',
        reasonMajorBump: 'Major version upgrade',
        reasonDepsChanged: 'Dependencies changed',
        reasonIncompatible: 'Incompatible engines',
        reasonFailedVersion: 'Previously failed; auto-update paused',
        reasonHostManaged: 'Provided by the DSH installation; updates follow DSH (npm latest {latest})',
        update: 'Update',
        updateLabel: 'Update {name}',
        openToUpdate: 'View',
        rollback: 'Rollback',
        rollbackTo: 'Rollback to {version}',
        autoToggleLabel: 'Auto-update {name} when idle',
        switchBlockedLocalPatch: 'Locked to manual because LOCAL-PATCH.md exists',
        switchBlockedGit: 'Git plugins update from their detail page',
        switchBlockedLocal: 'Local unpublished plugin',
        switchEnabledHint: 'Auto-updates new releases (including major versions) when DSH is idle, with health check and automatic rollback',
        switchDisabledHint: 'Enable to auto-update new releases (including major versions) when idle',
        phaseChecking: 'Checking…',
        phaseDownloading: 'Downloading…',
        phaseBackingUp: 'Backing up…',
        phaseReplacing: 'Replacing…',
        phaseReloading: 'Reloading…',
        phaseRollingBack: 'Rolling back…',
        phaseInstalling: 'Updating…',
        phaseUpdating: 'Updating…',
        clientRefreshBanner: 'Frontend bundle updated for {names}. Refresh the page to apply.',
        reloadPage: 'Refresh page',
        confirmUpdateTitle: 'Update {name}',
        backupAndUpdate: 'Backup & Update',
        warnLocalPatch: 'LOCAL-PATCH.md exists in this directory. Updating overwrites upstream files after taking a full backup.',
        warnMajorBump: 'This update crosses a major version boundary and may include breaking changes. A full backup is taken first; a failed health check rolls back automatically.',
        warnDepsChanged: 'Dependencies changed in the new version; run pnpm install if new dependencies are required.',
        warnIncompatible: 'The new version declares an engine range this host does not satisfy ({reason}). Forcing replaces files and runs the health check; failures roll back.',
        warnPrevFailed: 'This version failed previously ({reason}). Retry anyway?',
        confirmRollbackTitle: 'Rollback {name}',
        confirmRollbackDesc: 'Restore files from the most recent backup and trigger hot reload.',
        confirmRollbackBtn: 'Rollback',
        autoEnabledToast: 'Auto-update enabled for {name}',
        autoDisabledToast: 'Auto-update disabled for {name}',
        updateSuccessToast: '{name} updated to {to}',
        updateRolledBackToast: '{name} failed health check and rolled back: {reason}',
        updateFailedToast: '{name} update failed: {reason}',
        batchResultToast: 'Batch update finished: {ok} succeeded, {fail} failed',
        rollbackSuccessToast: '{name} rolled back to {to}',
        rollbackFailedToast: 'Rollback failed: {reason}',
        modeAuto: 'Auto',
        modeManual: 'Manual',
        modeRollback: 'Rollback',
        autoRolledBack: 'Auto rolled back',
        requestFailed: 'Request failed',
        scanFailed: 'Scan failed',
      },
    }

    function apply(ctx) {
      ctx.effect(function () {
        return injectStyles()
      }, 'upgrade-center: styles')
      ctx.effect(function () {
        return ctx.locale.register(NS, dictionaries)
      }, 'upgrade-center: locale')
      var t = ctx.locale.bind(NS)
      ctx.slots.inject('plugins.tab', function () {
        return ctx.slots.register({
          name: 'plugins.tab',
          id: TAB_ID,
          order: 60,
          locale: NS,
          label: function () { return t('tabTitle') },
          inject: function () { return { t: t } },
        }, UpgradeTab)
      })
    }

    exports.apply = apply
    exports.inject = ['slots', 'locale']
    return module.exports
  },
})
