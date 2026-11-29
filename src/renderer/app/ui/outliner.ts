// 0.5.0: outliner — lists the loaded objects by file name in the right
// sidebar. Selecting a row selects that object in the viewport and is the
// only way to reveal its animation zone on the timeline.
//
// 0.6.0: it is shown whenever the scene holds at least one object and is
// absent only for an empty scene (it used to need two). Whether it is open is
// a stored preference like every other panel's (main.ts), so it no longer
// opens itself when an object arrives. A single object still transforms
// without being selected here (ViewerApp.transformTarget).
import type { SceneObjectInfo, ViewerApp } from '../../viewer/ViewerApp'

export interface OutlinerOptions {
  /** "Add to scene…" (the + button in the panel header). */
  onAdd: () => void
}

export interface OutlinerHandle {
  refresh(): void
}

/** The outliner is present for any non-empty scene. */
export function outlinerVisible(objectCount: number): boolean {
  return objectCount >= 1
}

/** File names can repeat (same file added twice) — number the repeats. */
export function outlinerLabels(names: readonly string[]): string[] {
  const seen = new Map<string, number>()
  return names.map((name) => {
    const count = (seen.get(name) ?? 0) + 1
    seen.set(name, count)
    return count === 1 ? name : `${name} (${count})`
  })
}

function animationTooltip(object: SceneObjectInfo): string {
  const anim = object.animation
  if (!anim) return 'No animation'
  const clips =
    anim.clipCount === 1
      ? `1 clip (${anim.clips[0].name})`
      : `${anim.clipCount} clips, played as one block (${anim.clips.map((clip) => clip.name).join(', ')})`
  const fps = Number(anim.fps.toFixed(2))
  return `${clips} · frames ${anim.firstFrame}–${anim.lastFrame} · ${fps} fps`
}

const ICON_MESH =
  '<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M6 1.2l4.2 2.4v4.8L6 10.8 1.8 8.4V3.6L6 1.2zM1.8 3.6L6 6l4.2-2.4M6 6v4.8" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/></svg>'
const ICON_ANIM =
  '<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M1.5 8.5c1.6 0 1.6-5 3.2-5s1.6 5 3.2 5 1.2-2.2 2.6-2.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>'
const ICON_REMOVE =
  '<svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M2 2l6 6M8 2L2 8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>'

export function initOutliner(viewer: ViewerApp, options: OutlinerOptions): OutlinerHandle {
  const panel = document.getElementById('panel-outliner') as HTMLElement
  const list = document.getElementById('outliner-list') as HTMLElement
  const addBtn = document.getElementById('outliner-add') as HTMLButtonElement

  /** What the rows currently show — scene changes that don't alter it skip the rebuild. */
  let rendered = ''

  function refresh(): void {
    const objects = viewer.getObjects()
    const visible = outlinerVisible(objects.length)
    if (panel.hidden === visible) panel.hidden = !visible
    const selectedId = viewer.getSelectedId()
    const signature = visible
      ? `${selectedId}|${objects.map((object) => `${object.id}:${object.name}`).join('|')}`
      : ''
    if (signature === rendered) return
    rendered = signature
    list.textContent = ''
    if (!visible) return

    const labels = outlinerLabels(objects.map((object) => object.name))
    objects.forEach((object, index) => {
      const selected = object.id === selectedId
      const row = document.createElement('div')
      row.className = 'outliner-row' + (selected ? ' selected' : '')
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(selected))
      row.tabIndex = 0
      row.title = `${object.name}\n${animationTooltip(object)}`

      const icon = document.createElement('span')
      icon.className = 'outliner-icon'
      icon.innerHTML = ICON_MESH

      const name = document.createElement('span')
      name.className = 'outliner-name'
      name.textContent = labels[index]

      row.append(icon, name)

      if (object.animation) {
        const anim = document.createElement('span')
        anim.className = 'outliner-anim'
        anim.innerHTML = ICON_ANIM
        row.append(anim)
      }

      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'outliner-remove'
      remove.title = 'Remove from scene'
      remove.setAttribute('aria-label', `Remove ${object.name} from the scene`)
      remove.innerHTML = ICON_REMOVE
      remove.addEventListener('click', (e) => {
        e.stopPropagation()
        viewer.removeObject(object.id)
      })
      row.append(remove)

      const toggle = () => viewer.selectObject(selected ? null : object.id)
      row.addEventListener('click', toggle)
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          toggle()
        }
      })
      list.append(row)
    })
  }

  // Clicking the empty part of the list clears the selection.
  list.addEventListener('click', (e) => {
    if (e.target === list) viewer.selectObject(null)
  })

  addBtn.addEventListener('click', (e) => {
    e.stopPropagation() // the header itself toggles collapse
    options.onAdd()
  })

  viewer.onSceneChange(refresh)
  refresh()
  return { refresh }
}
