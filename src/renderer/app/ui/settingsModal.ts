// 0.5.1: the Settings window. One section at a time behind a tab bar:
// Navigation, Viewer (0.6.0), File associations, About. The markup lives in
// index.html.
//
// File associations are additive only (see associationPlan.ts): the list marks
// which types to add, and nothing here releases one.
import type { ViewerState } from '../state/viewerState'
import {
  SPACEMOUSE_TUNING_DEFAULTS,
  SPACEMOUSE_TUNING_RANGE,
  type SpaceMouseTuning,
} from '../../viewer/controls/spaceMouseMath'
import { formatGain, gainFromSlider, gainSliderBounds, sliderFromGain } from './gainSlider'
import { descriptorFor } from '../formats/formatRegistry'
import {
  appMode,
  applyResultSummary,
  familyOwnership,
  groupFamilies,
  normaliseStates,
  ownedCount,
  pendingAssociations,
  pendingSummary,
  type AppMode,
  type AssociationFamilyInfo,
  type AssociationOwnership,
  type ExtensionStates,
  type StatusLine,
} from './associationPlan'

export type SettingsSection = 'nav' | 'viewer' | 'assoc' | 'about'

export interface GamepadStatusLine {
  tone: 'neutral' | 'warn' | 'ok'
  text: string
}

export interface SettingsModalDeps {
  state: ViewerState
  /** The current gamepad state, worded for the status note. */
  gamepadStatus: () => GamepadStatusLine
  /** Apply and persist; the caller owns the gamepad controller. */
  setGamepadEnabled: (enabled: boolean) => void
  setInvertLookY: (inverted: boolean) => void
  /** 0.6.0: the SpaceMouse state, worded for its status note. */
  spaceMouseStatus: () => GamepadStatusLine
  /** 0.6.0: apply and persist; the caller owns the SpaceMouse controller. */
  setSpaceMouseEnabled: (enabled: boolean) => void
  /** 0.6.0: the SpaceMouse sensitivity settings as stored. */
  spaceMouseTuning: () => SpaceMouseTuning
  /**
   * 0.6.0: apply one sensitivity at once and persist it. `live` is a slider
   * mid-drag (written at intervals); `commitSettings` ends the drag.
   */
  setSpaceMouseTuning: (name: keyof SpaceMouseTuning, value: number, live: boolean) => void
  commitSettings: () => void
  resetNavigation: () => void
  /** 0.6.0: every viewer preference back to its default, applied live. */
  resetViewerPreferences: () => void
  /** 0.6.0: a problem with the settings file worth showing, or null. */
  preferencesStatus: () => StatusLine | null
}

export interface SettingsModalHandle {
  open(section?: SettingsSection): void
  close(): void
  isOpen(): boolean
  /** Re-read the navigation state (the gamepad connected, disconnected, ...). */
  refreshNavigation(): void
  /** Re-read the settings-file status line. */
  refreshViewer(): void
}

const SECTIONS: SettingsSection[] = ['nav', 'viewer', 'assoc', 'about']

const OWNERSHIP_BADGE: Record<AssociationOwnership, { text: string; className: string }> = {
  owned: { text: 'Owned', className: 'is-owned' },
  mixed: { text: 'Partly owned', className: 'is-mixed' },
  installed: { text: 'Installed copy', className: 'is-installed' },
  other: { text: 'Other app', className: 'is-other' },
  none: { text: 'Not set', className: 'is-none' },
}

const INSTALLED_HINT = 'Opens with the installed AssetViewer. Tick it to open with this copy instead.'

const OWNED_HINT =
  "Owned by AssetViewer. To give it to another app, use Windows Settings > Apps > Default apps or that app's own settings."

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`settings: #${id} is missing from index.html`)
  return el as T
}

function setNote(el: HTMLElement, line: StatusLine, baseClass: string): void {
  el.className = line.tone === 'neutral' ? baseClass : `${baseClass} is-${line.tone}`
  el.textContent = line.text
}

export function initSettingsModal(deps: SettingsModalDeps): SettingsModalHandle {
  const api = window.electronAPI
  const overlay = byId<HTMLDivElement>('settings-overlay')
  const modal = overlay.querySelector<HTMLElement>('.settings-modal')!
  const tabs = SECTIONS.map((s) => byId<HTMLButtonElement>(`settings-tab-${s}`))
  const panes = SECTIONS.map((s) => byId<HTMLElement>(`settings-pane-${s}`))
  const assocActions = byId<HTMLElement>('assoc-actions')

  let current: SettingsSection = 'nav'

  // How this copy runs decides how the installer's associations read: its own
  // in the installed build, "installed copy" from a portable or dev build.
  type AboutInfo = Awaited<ReturnType<typeof api.aboutInfo>>
  let aboutInfoOnce: Promise<AboutInfo> | null = null
  const aboutInfo = (): Promise<AboutInfo> => {
    aboutInfoOnce ??= api.aboutInfo()
    // A failed read is retried on the next call instead of being cached.
    aboutInfoOnce.catch(() => {
      aboutInfoOnce = null
    })
    return aboutInfoOnce
  }
  const mode = async (): Promise<AppMode> => appMode(await aboutInfo())
  /** What to give focus back to on close (the gear button, when it opened us). */
  let opener: HTMLElement | null = null

  // ----- Sections and tabs -----

  function select(section: SettingsSection, focusTab = false): void {
    current = section
    SECTIONS.forEach((s, i) => {
      const active = s === section
      tabs[i].setAttribute('aria-selected', String(active))
      tabs[i].tabIndex = active ? 0 : -1
      panes[i].hidden = !active
    })
    assocActions.hidden = section !== 'assoc'
    panes[SECTIONS.indexOf(section)].scrollTop = 0
    if (focusTab) tabs[SECTIONS.indexOf(section)].focus()
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(SECTIONS[i]))
    tab.addEventListener('keydown', (e) => {
      const last = SECTIONS.length - 1
      const next =
        e.key === 'ArrowRight' ? (i === last ? 0 : i + 1)
        : e.key === 'ArrowLeft' ? (i === 0 ? last : i - 1)
        : e.key === 'Home' ? 0
        : e.key === 'End' ? last
        : -1
      if (next < 0) return
      e.preventDefault()
      select(SECTIONS[next], true)
    })
  })

  // ----- Open / close, focus trap, backdrop -----

  function focusable(): HTMLElement[] {
    return [...modal.querySelectorAll<HTMLElement>('button, input, select, summary, a[href]')].filter(
      (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.offsetParent !== null
    )
  }

  overlay.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return
    const items = focusable()
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement as HTMLElement | null
    const inside = active !== null && modal.contains(active)
    if (e.shiftKey && (!inside || active === first)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (!inside || active === last)) {
      e.preventDefault()
      first.focus()
    }
  })

  // Close on a click that both starts and ends on the backdrop, so a drag that
  // begins inside the window (selecting the path, say) never closes it.
  let pressedOnBackdrop = false
  overlay.addEventListener('mousedown', (e) => {
    pressedOnBackdrop = e.target === overlay
  })
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && pressedOnBackdrop) close()
    pressedOnBackdrop = false
  })

  function open(section: SettingsSection = 'nav'): void {
    const active = document.activeElement
    opener = active instanceof HTMLElement && active.id === 'status-settings' ? active : null
    overlay.hidden = false
    assocResult.hidden = true
    copyStatus.textContent = ''
    refreshNavigation()
    refreshViewer()
    select(section, true)
    void loadAbout()
    void loadAssociations()
  }

  function close(): void {
    if (overlay.hidden) return
    overlay.hidden = true
    opener?.focus()
    opener = null
  }

  byId('settings-close').addEventListener('click', close)

  // ----- Navigation -----

  const gamepadSwitch = byId<HTMLButtonElement>('nav-gamepad-enabled')
  const invertSwitch = byId<HTMLButtonElement>('nav-gamepad-invert-y')
  const invertRow = byId('nav-invert-row')
  const navStatus = byId('nav-gamepad-status')
  const spaceMouseSwitch = byId<HTMLButtonElement>('nav-spacemouse-enabled')
  const spaceMouseStatus = byId('nav-spacemouse-status')

  // SpaceMouse sensitivity: one slider per SpaceMouseTuning field. The gains
  // run on a log scale (gainSlider.ts); the curve is its exponent, as is.
  const tuningBox = byId('nav-spacemouse-tuning')
  const tuningSliders = [...tuningBox.querySelectorAll<HTMLInputElement>('input[data-tuning]')].map((input) => {
    const name = input.dataset.tuning as keyof SpaceMouseTuning
    const range = SPACEMOUSE_TUNING_RANGE
    const isCurve = name === 'curve'
    const bounds = isCurve
      ? { min: range.curveMin, max: range.curveMax }
      : gainSliderBounds(range.gainMin, range.gainMax)
    input.min = String(bounds.min)
    input.max = String(bounds.max)
    const readout = byId(`${input.id}-val`)
    const show = (value: number): void => {
      input.value = String(isCurve ? value : sliderFromGain(value))
      readout.textContent = isCurve ? value.toFixed(2) : formatGain(value)
    }
    const read = (): number =>
      isCurve ? parseFloat(input.value) : gainFromSlider(parseFloat(input.value), range.gainMin, range.gainMax)
    input.addEventListener('input', () => {
      const value = read()
      deps.setSpaceMouseTuning(name, value, true)
      readout.textContent = isCurve ? value.toFixed(2) : formatGain(value)
    })
    input.addEventListener('change', () => deps.commitSettings())
    input.addEventListener('dblclick', () => {
      deps.setSpaceMouseTuning(name, SPACEMOUSE_TUNING_DEFAULTS[name], false)
      show(SPACEMOUSE_TUNING_DEFAULTS[name])
    })
    return { name, input, show }
  })

  function refreshNavigation(): void {
    const { gamepadEnabled, invertLookY, spaceMouseEnabled } = deps.state.data
    spaceMouseSwitch.setAttribute('aria-checked', String(spaceMouseEnabled))
    setNote(spaceMouseStatus, deps.spaceMouseStatus(), 'note')
    const tuning = deps.spaceMouseTuning()
    tuningBox.classList.toggle('is-disabled', !spaceMouseEnabled)
    for (const slider of tuningSliders) {
      slider.input.disabled = !spaceMouseEnabled
      // A slider being dragged is the source of the value, not a reader of it.
      if (document.activeElement !== slider.input || !slider.input.matches(':active')) slider.show(tuning[slider.name])
    }
    gamepadSwitch.setAttribute('aria-checked', String(gamepadEnabled))
    invertSwitch.setAttribute('aria-checked', String(invertLookY))
    invertSwitch.disabled = !gamepadEnabled
    invertRow.classList.toggle('is-disabled', !gamepadEnabled)
    setNote(navStatus, deps.gamepadStatus(), 'note')
  }

  spaceMouseSwitch.addEventListener('click', () => {
    deps.setSpaceMouseEnabled(!deps.state.data.spaceMouseEnabled)
    refreshNavigation()
  })
  gamepadSwitch.addEventListener('click', () => {
    deps.setGamepadEnabled(!deps.state.data.gamepadEnabled)
    refreshNavigation()
  })
  invertSwitch.addEventListener('click', () => {
    deps.setInvertLookY(!deps.state.data.invertLookY)
    refreshNavigation()
  })
  byId('nav-reset').addEventListener('click', () => {
    deps.resetNavigation()
    refreshNavigation()
  })

  // ----- Viewer preferences (0.6.0) -----

  const prefsStatus = byId('prefs-status')
  const prefsReset = byId<HTMLButtonElement>('prefs-reset')
  const prefsConfirm = byId('prefs-reset-confirm')

  function showResetConfirm(show: boolean): void {
    prefsConfirm.hidden = !show
    prefsReset.hidden = show
  }

  function refreshViewer(): void {
    const line = deps.preferencesStatus()
    prefsStatus.hidden = line === null
    if (line) setNote(prefsStatus, line, 'note')
    showResetConfirm(false)
  }

  // Reset asks first, in place: a second window on top of this one would need
  // its own focus handling for one question.
  prefsReset.addEventListener('click', () => {
    showResetConfirm(true)
    byId<HTMLButtonElement>('prefs-reset-cancel').focus()
  })
  byId('prefs-reset-cancel').addEventListener('click', () => {
    showResetConfirm(false)
    prefsReset.focus()
  })
  byId('prefs-reset-ok').addEventListener('click', () => {
    deps.resetViewerPreferences()
    refreshViewer()
    prefsReset.focus()
  })

  // ----- File associations -----

  const assocList = byId('assoc-list')
  const assocStatus = byId('assoc-status')
  const assocResult = byId('assoc-result')
  const assocApply = byId<HTMLButtonElement>('assoc-apply')
  const assocTools = [
    byId<HTMLButtonElement>('assoc-select-all'),
    byId<HTMLButtonElement>('assoc-clear'),
    byId<HTMLButtonElement>('assoc-refresh'),
  ]
  // Owned rows are locked, so this is how an owned type is written again: it
  // points the owned types at the copy that is running (after a move, say).
  const assocReapply = byId<HTMLButtonElement>('assoc-reapply')
  let reapplyOwned = false
  const pending = () => pendingAssociations(families ?? [], states, checked, { reapplyOwned })

  let families: AssociationFamilyInfo[] | null = null
  let states: ExtensionStates = {}
  const checked = new Set<string>()
  let busy = false
  let loaded = false
  let loadToken = 0

  const allExtensions = (): string[] => (families ?? []).flatMap((f) => f.extensions)

  /** The registry's states, with the installer's entries read as AssetViewer's. */
  async function readStates(extensions: string[]): Promise<ExtensionStates> {
    const [raw, runMode] = await Promise.all([api.listAssociations(extensions), mode()])
    return normaliseStates(raw, runMode === 'Installed')
  }

  function updatePending(): void {
    const ready = loaded && families !== null
    const owned = ready ? ownedCount(families!, states) : 0
    if (owned === 0) reapplyOwned = false
    const summary = ready ? pendingSummary(pending()) : { tone: 'neutral' as const, text: '', canApply: false }
    if (!busy) setNote(assocStatus, summary, 'assoc-status')
    assocApply.disabled = busy || !summary.canApply
    for (const tool of assocTools) tool.disabled = busy || !ready
    // Refresh is the way out of a failed read, so it stays available.
    assocTools[2].disabled = busy
    assocReapply.disabled = busy || owned === 0
    assocReapply.setAttribute('aria-pressed', String(reapplyOwned))
    assocReapply.title =
      owned === 0
        ? 'No owned types yet.'
        : 'Write the owned types again so they point at this copy of AssetViewer.'
  }

  function message(className: string, text: string, retry: boolean): void {
    assocList.textContent = ''
    const box = document.createElement('div')
    box.className = className
    const p = document.createElement('p')
    p.textContent = text
    box.append(p)
    if (retry) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'export-btn'
      button.textContent = 'Try again'
      button.addEventListener('click', () => void loadAssociations())
      box.append(button)
    }
    assocList.append(box)
  }

  function renderAssociations(): void {
    if (!families) return
    if (families.length === 0) {
      message('settings-empty', 'No file types to associate were found.', true)
      updatePending()
      return
    }
    assocList.textContent = ''
    for (const group of groupFamilies(families, (ext) => descriptorFor(ext)?.category)) {
      const title = document.createElement('div')
      title.className = 'assoc-group-title'
      title.textContent = group.label
      assocList.append(title)

      for (const family of group.families) {
        const ownership = familyOwnership(family.extensions, states)
        const row = document.createElement('label')
        row.className = 'assoc-row'

        const box = document.createElement('input')
        box.type = 'checkbox'
        box.dataset.family = family.id
        if (ownership === 'owned') {
          box.checked = true
          box.disabled = true
          row.classList.add('is-locked')
          row.title = OWNED_HINT
        } else {
          if (ownership === 'installed') row.title = INSTALLED_HINT
          box.checked = checked.has(family.id)
          box.indeterminate = ownership === 'mixed' && !box.checked
          box.addEventListener('change', () => {
            if (box.checked) checked.add(family.id)
            else checked.delete(family.id)
            // An unticked, partly owned family goes back to showing "partly".
            box.indeterminate = ownership === 'mixed' && !box.checked
            updatePending()
          })
        }

        const name = document.createElement('span')
        name.className = 'assoc-name'
        name.textContent = family.label

        const badge = document.createElement('span')
        badge.className = `assoc-state ${OWNERSHIP_BADGE[ownership].className}`
        badge.textContent = OWNERSHIP_BADGE[ownership].text

        const exts = document.createElement('span')
        exts.className = 'assoc-exts'
        for (const ext of family.extensions) {
          const chip = document.createElement('span')
          chip.className = 'ext-chip'
          chip.textContent = `.${ext}`
          exts.append(chip)
        }

        row.append(box, name, badge, exts)
        assocList.append(row)
      }
    }
    updatePending()
  }

  async function loadAssociations(): Promise<void> {
    const token = ++loadToken
    loaded = false
    checked.clear()
    reapplyOwned = false
    message('settings-loading', 'Reading the registry...', false)
    updatePending()
    try {
      const list = families ?? (await api.listAssociationFamilies())
      const next = await readStates(list.flatMap((f) => f.extensions))
      if (token !== loadToken) return
      families = list
      states = next
      loaded = true
      renderAssociations()
    } catch (err) {
      if (token !== loadToken) return
      console.error('settings: could not read file associations', err)
      message('note is-error settings-error', 'Could not read the registry. Try again.', true)
      updatePending()
    }
  }

  function showResult(line: StatusLine, failed: Array<{ keyPath: string; stderr: string }>): void {
    assocResult.textContent = ''
    assocResult.className = line.tone === 'neutral' ? 'note' : `note is-${line.tone}`
    const text = document.createElement('p')
    text.textContent = line.text
    assocResult.append(text)
    if (failed.length > 0) {
      const details = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = 'Show details'
      const list = document.createElement('ul')
      for (const item of failed) {
        const li = document.createElement('li')
        li.textContent = item.stderr ? `${item.keyPath}: ${item.stderr}` : item.keyPath
        list.append(li)
      }
      details.append(summary, list)
      assocResult.append(details)
    }
    assocResult.hidden = false
  }

  assocTools[0].addEventListener('click', () => {
    for (const family of families ?? []) {
      if (familyOwnership(family.extensions, states) !== 'owned') checked.add(family.id)
    }
    renderAssociations()
  })
  assocTools[1].addEventListener('click', () => {
    checked.clear()
    reapplyOwned = false
    renderAssociations()
  })
  assocReapply.addEventListener('click', () => {
    reapplyOwned = !reapplyOwned
    updatePending()
  })
  assocTools[2].addEventListener('click', () => {
    assocResult.hidden = true
    void loadAssociations()
  })

  assocApply.addEventListener('click', async () => {
    if (busy || !families) return
    const plan = pending()
    const ids = [...plan.add, ...plan.reapply]
    if (ids.length === 0) return
    busy = true
    setNote(assocStatus, { tone: 'neutral', text: 'Writing registry entries...' }, 'assoc-status')
    updatePending()
    try {
      const report = await api.applyAssociations(ids)
      // Re-read every family, not only the applied ones, so the list is the registry's truth.
      states = await readStates(allExtensions())
      checked.clear()
      reapplyOwned = false
      showResult(applyResultSummary(plan.add.length, report.failed.length, plan.reapply.length), report.failed)
    } catch (err) {
      console.error('settings: applying file associations failed', err)
      showResult({ tone: 'error', text: 'Could not write to the registry. Try again.' }, [])
    } finally {
      busy = false
      renderAssociations()
    }
  })

  // ----- About -----

  const aboutExe = byId('about-exe')
  const copyStatus = byId('about-copy-status')
  let exePath = ''

  async function loadAbout(): Promise<void> {
    try {
      const info = await aboutInfo()
      exePath = info.exePath
      byId('about-version').textContent = info.appVersion
      byId('about-electron').textContent = info.electron
      byId('about-node').textContent = info.node
      byId('about-mode').textContent = appMode(info)
      aboutExe.textContent = info.exePath
    } catch (err) {
      console.error('settings: could not read app info', err)
    }
  }

  byId('about-copy').addEventListener('click', () => {
    if (!exePath) return
    navigator.clipboard.writeText(exePath).then(
      () => {
        copyStatus.textContent = 'Copied.'
      },
      () => {
        copyStatus.textContent = 'Could not copy. Select the path and press Ctrl+C.'
      }
    )
  })

  select('nav')
  refreshNavigation()
  updatePending()

  return { open, close, isOpen: () => !overlay.hidden, refreshNavigation, refreshViewer }
}
