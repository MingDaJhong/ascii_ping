/**
 * 說明頁的場面（manual-media.mjs 用）：每一張圖、每一段影片在哪一關、哪裡、做什麼。
 * go 是送進網頁裡跑的（只看得到 PAGE 裡的 H），所以不能用這個檔案裡的其他東西
 */

/** 網頁裡的小工具 */
export const PAGE = `(() => {
  const S = globalThis.__sonar
  const w = S.world
  const lv = w.level
  w.terrain.farm = null
  lv.coach = null // 不要教學、演習（會多壞一種）
  const pt = { x: 0, y: 0 }
  const frames = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(ok))))
  const H = globalThis.H = {
    S, w, lv, plan: lv.plan,
    /** 放到路線上 s 公尺的地方（dx、dy：再挪幾公尺；face：船頭朝哪邊，不寫就照路線） */
    at(s, dx = 0, dy = 0, face = lv.faceAt(s)) {
      lv.pointAt(s, pt)
      w.teleport(pt.x + dx, pt.y + dy, face)
    },
    to(x, y, face = 1) { w.teleport(x, y, face) },
    /** 走幾秒（x、y：方向鍵） */
    run(sec, x = 0, y = 0) {
      w.input.x = x
      w.input.y = y
      for (let k = Math.round(sec * 60); k > 0; k--) w.step(1 / 60)
      w.input.x = w.input.y = 0
    },
    /** 走到世界時間 t */
    until(t, x = 0) { H.run(Math.max(0, t - w.t), x) },
    ping() { w.ping() },
    /** 發聲納、等波前掃出去 sec 秒（剛掃過的岩壁最亮） */
    sweep(sec, x = 0) {
      w.lastPing = -99
      w.ping()
      H.run(sec, x)
    },
    /** 路線上 s0～s1 最窄的地方 */
    narrow(s0, s1) {
      let best = 1e9
      let at = s0
      for (let s = s0; s < s1; s += 1) {
        lv.pointAt(s, pt)
        const d = w.terrain.sdf(pt.x, pt.y + 1)
        if (d < best) [best, at] = [d, s]
      }
      return at
    },
    /** 放到第一隻千眼的旁邊（離窩 far 公尺，照水路走過去的方向：中間沒有岩石） */
    meet(far) {
      const e = lv.eyes[0]
      const { nodes, links, home } = e.lair
      const a = nodes[home]
      const b = nodes[links[home][0]]
      const u = far / Math.hypot(b.x - a.x, b.y - a.y)
      w.teleport(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u - 3.9, a.x > b.x ? 1 : -1)
      return e
    },
    /** 停在原地一步一步走，直到 until()（最多 40 秒） */
    stay(until) { for (let k = 0; k < 2400 && !until(); k++) w.step(1 / 60) },
    /** 走到打撈箱 l 的燈亮的那一下 */
    lamp(l) { while ((w.t + l.seed) % 1.8 > 0.12) w.step(1 / 60) },
    light(on) { w.sub.light = on },
    /** 只留哪一塊：中心 (x, y)、寬幾公尺（不寫 = 整個畫面） */
    crop: null,
    frame(x, y, m) { H.crop = [x, y, m] },
    async pic(go, ratio) {
      go(H)
      await frames()
      await frames() // 解夢的轉盤，火分三格才畫完
      const b = S.stage.box
      const k = b.w / w.viewW
      const full = Math.min(b.w, b.h / ratio)
      const [x, y, m] = H.crop ?? [w.cam.x + w.shake.x, w.cam.y + w.shake.y, full / k]
      const wide = Math.min(full, m * k)
      const px = b.x + b.w / 2 + (x - w.cam.x - w.shake.x) * k - wide / 2
      const py = b.y + b.h / 2 - (y - w.cam.y - w.shake.y) * k - (wide * ratio) / 2
      return [Math.max(b.x, Math.min(b.x + b.w - wide, px)), Math.max(b.y, Math.min(b.y + b.h - wide * ratio, py)), wide]
    },
  }

  // ── 修船的影片：一格一格走，照 go 給的動作按鍵、動手指 ──
  const F = w.faults
  const KEYS = ['left', 'right', 'up', 'down'] // fault.ts 的 SEQ_KEYS
  const el = (cls, html = '') => {
    const e = document.createElement('div')
    e.className = cls
    e.innerHTML = html
    return e
  }
  let act, T = 0, okAt = -1, layer, capEl, touch
  const held = {}
  const born = new WeakMap()
  Object.assign(H, {
    F, KEYS,
    /** 鍵盤：按一下（畫面上的鍵帽亮一下）、按住、放開 */
    press(k) { w.press(k); held[k] = T + 0.17 },
    hold(k) { w.press(k); held[k] = Infinity },
    release(k) { w.release(k); held[k] = 0 },
    /** 手指：放下、移動、放開（畫面中間是 0, 0；CSS 像素） */
    px(x) { return innerWidth / 2 + x },
    py(y) { return innerHeight / 2 + y },
    down(x, y) { H.fx = x; H.fy = y; H.fon = true; S.touch.repair.start(w, 1, H.px(x), H.py(y), w.t, innerHeight) },
    move(x, y) { H.fx = x; H.fy = y; if (H.fon) S.touch.repair.move(w, 1, H.px(x), H.py(y), w.t) },
    up() { if (H.fon) S.touch.repair.end(w, 1); H.fon = false },
    stick(x) { H.sx = x; S.touch.repair.stick(w, x) },
    /** 船身的局部座標在畫面上離中間多遠 */
    spot(i) {
      const p = w.pose()
      const c = Math.cos(p.pitch), n = Math.sin(p.pitch), k = p.k ?? 1
      const u = F.spotU[i] * k, v = F.spotV[i]
      const b = S.stage.box
      const m = b.w / w.viewW
      return [(p.x + u * c - v * n - w.cam.x) * m, -(p.y + u * n + v * c - w.cam.y) * m]
    },
    /** 一筆畫開機圖形、點火圖形（t0 開始）：每一步 45 像素，兩組中間放開 */
    tracer(H, t0) {
      let x = -45, y = 60, dir = -1, left = 0, r = 0, wait = t0
      return (t, h) => {
        if (t < wait || F.bootFor < 0) return
        if (!H.fon) { x = -45 + 45 * (F.bootAt[F.bootR] % 3); y = 45 + 45 * Math.floor(F.bootAt[F.bootR] / 3); H.down(x, y); r = F.bootR; left = 0; wait = t + 0.15; return }
        if (left <= 0) {
          if (F.bootR !== r || F.bootNext < 0) { H.up(); wait = t + 0.6; return }
          dir = F.bootNext
          left = 45
        }
        const d = Math.min(left, 45 * h / 0.24)
        left -= d
        x += dir === 0 ? -d : dir === 1 ? d : 0
        y += dir === 2 ? -d : dir === 3 ? d : 0
        H.move(x, y)
      }
    },
    cap(t) { capEl.textContent = t; capEl.style.display = t ? '' : 'none' },
    clip(go, isTouch, opt) {
      touch = isTouch
      document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: touch ? 'touch' : 'mouse', bubbles: true }))
      if (touch) dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }))
      layer = el('mv')
      capEl = el('mv-cap')
      layer.append(capEl)
      H.cap('')
      if (!touch) {
        const arrows = '<div class="mv-arrows"><div class="mv-k up">↑</div><div class="mv-k left">←</div><div class="mv-k down">↓</div><div class="mv-k right">→</div></div>'
        const space = '<div class="mv-k space">空白鍵</div>'
        layer.append(el('mv-keys', opt.keys === 'space' ? space : opt.keys === 'arrows' ? arrows : space + arrows))
      } else if (opt.stick) layer.append(el('mv-stick', '<i></i>'))
      else layer.append(el('mv-finger'))
      document.body.append(layer)
      H.fx = 60
      H.fy = 70
      H.at(700)
      H.run(1.2)
      act = go(H)
    },
    async next(dt) {
      for (let k = 0; k < 3; k++) {
        const h = dt / 3
        T += h
        if (okAt < 0) act(T, h)
        w.step(h)
        S.touch.repair.step(w, h)
      }
      if (okAt < 0 && T > 1 && F.active === 0) {
        okAt = T
        H.up()
        H.cap('')
        layer.append(el('mv-ok', '修好了'))
      }
      if (okAt > 0 && T > okAt + 1.1) return false
      for (const k in held) layer.querySelector('.mv-k.' + k)?.classList.toggle('on', held[k] > T)
      const f = layer.querySelector('.mv-finger')
      if (f) {
        f.style.transform = 'translate(' + H.px(H.fx) + 'px,' + H.py(H.fy) + 'px)'
        f.classList.toggle('on', !!H.fon)
      }
      const st = layer.querySelector('.mv-stick i')
      if (st) st.style.transform = 'translateX(' + 26 * (H.sx ?? 0) + 'px)'
      await frames()
      // 提示的動畫照影片的時間走，不照真的時間（拍一格要花好幾格的時間）
      for (const a of document.getAnimations()) {
        if (!born.has(a)) born.set(a, T)
        a.pause()
        a.currentTime = (T - born.get(a)) * 1000
      }
      return true
    },
  })
})()`

/**
 * 地形的圖。q：哪一關；lum：打亮多少；show：留著哪個圖標（mark：放大多少）；
 * size：畫面開多寬（拍很近的東西要開大，字才夠細）
 */
export const PICS = {
  // 一靠近就撈起來了：打撈臂先停住，箱子才看得到
  crate: { q: 'train', size: 2240, go: (H) => { const l = H.lv.salvage.items[3]; H.lv.salvage.grab = () => {}; H.to(l.x - 5, l.y - 3, 1); H.run(0.8); H.sweep(0.8); H.lamp(l); H.frame(l.x - 4, l.by + 7, 48) } },
  mark: { q: 'level=9', size: 1440, go: (H) => { const m = H.plan.marks[0]; H.to(m.x - 24, m.y, 1); H.run(1); H.sweep(1); H.frame(m.x - 8, m.y + 1, 56) } },
  // 據點：門開著、船在門外面（不要真的過關：會自動開進去）
  home: { q: 'level=9', size: 1440, go: (H) => { const { goal, home } = H.plan; H.lv.update = () => {}; H.lv.gate = 0.55; H.to(goal.x + 4 * home.dir, goal.y - 2, home.dir); H.run(1); H.sweep(1.2); H.frame(home.x - 12 * home.dir, home.y + 23, 100) } },
  vent: { q: 'level=6', size: 1440, go: (H) => { H.at(200); H.until(6.7); H.sweep(1.3); H.frame(H.w.sub.x + 6, H.w.sub.y - 3, 90) } },
  volcano: { q: 'level=4', go: (H) => { H.at(3460); H.until(14.2) } },
  super: { q: 'level=10', lum: 1.3, go: (H) => { H.at(1140); H.until(23) } },
  ice: { q: 'level=1', go: (H) => { H.at(3056); H.run(2); H.sweep(1.1) } },
  'murk-on': { q: 'level=2', go: (H) => { H.at(1870); H.run(2); H.sweep(1) } },
  'murk-off': { q: 'level=2', go: (H) => { H.at(1870); H.light(false); H.run(2); H.sweep(1) } },
  flow: { q: 'level=6', show: '.flow', mark: 4, size: 1600, lum: 2.3, go: (H) => { let b = 0; let at = 3560; for (let s = 3490; s < 3640; s += 6) { H.at(s); H.run(0.3); const v = Math.hypot(H.w.haz.ux, H.w.haz.uy); if (v > b) [b, at] = [v, s] } H.at(at); H.light(false); H.run(1.2); H.sweep(1); H.frame(H.w.sub.x, H.w.sub.y - 3, 80) } },
  cliff: { q: 'level=2', show: '.sink', mark: 4, size: 1440, go: (H) => { H.at(3810); H.run(1); H.sweep(1.2); H.frame(H.w.sub.x + 4, H.w.sub.y - 2, 90) } },
  ore: { q: 'level=9', size: 1760, lum: 1.9, go: (H) => { H.at(3160); H.run(1); H.sweep(0.75); H.frame(H.w.sub.x + 15 * H.w.sub.face, H.w.sub.y - 3, 62) } },
  // 千眼：追過來、快要撞到的那一刻；咬過一口以後跟著船的小眼睛（state 6 是 eyes.ts 的 EYE.TAIL，身體長回來一成多）
  eyes: { q: 'level=9', size: 1440, lum: 1.4, go: (H) => { const e = H.meet(60); H.stay(() => { if (H.w.t - H.w.lastPing > 5) H.ping(); return e.near < 16 && e.hunting }); H.frame(H.w.sub.x + 0.58 * (e.x - H.w.sub.x), (H.w.sub.y + 3 + e.y) / 2, 100) } },
  'eyes-tail': { q: 'level=8', size: 1600, lum: 1.6, go: (H) => { const e = H.meet(45); H.stay(() => { if (e.bites === 0 && H.w.t - H.w.lastPing > 5) H.ping(); return e.state === 6 && e.form > 0.1 }); H.frame((H.w.sub.x + e.x) / 2, (H.w.sub.y + 3 + e.y) / 2, 70) } },
  // 異文：抓著船說話（talk.ts 的 TALK.SAY，牠正亮著：身上浮出牠的字）；三件都還了，打穿岩石
  yiwen: { q: 'level=3', size: 1440, lum: 1.3, go: (H) => { const Y = H.lv.yiwen; const { talk } = Y.den; H.light(true); H.to(talk.ax, talk.ay, Math.sign(talk.x - talk.ax)); H.stay(() => Y.talk?.phase === 1 && Y.look.lit > 0.95 && Y.look.runeK > 0.9); H.run(0.1); H.frame((H.w.sub.x + talk.x) / 2, talk.y - 2, 92) } },
  'yiwen-fire': { q: 'level=7&yiwen=4', size: 1440, lum: 1.2, go: (H) => { const Y = H.lv.yiwen; const { beam, dust } = Y.look; H.stay(() => Y.grab?.there); Y.lamp(true, H.w.t); H.run(2.4); Y.lamp(false, H.w.t); H.run(1.4); H.frame((beam.x + dust.x) / 2, (beam.y + dust.y) / 2, 100) } },
  // 井主：紅眼睛把船圍起來、觸手要抓下來了（act 1 是 lord.ts 的 ACT.AIM）；被拖進夢裡，解到一半
  lord: { q: 'level=2&lord=2', size: 1440, lum: 1.3, go: (H) => { const L = H.lv.lord; H.stay(() => L.act === 1 && H.w.t - L.actT > 0.8 * L.lead); H.frame((H.w.sub.x + L.x) / 2, (H.w.sub.y + 3 + L.y) / 2, 100) } },
  'lord-dream': { q: 'level=2&lord=4', lum: 1, show: '.dial', go: (H) => { const L = H.lv.lord; document.querySelector('.dial .dn').style.display = 'none'; H.stay(() => { const { past, zone, wide, prog } = L; if (past > 0.02 && past < wide - 0.01) L.tap(H.w); return prog > 0.4 && Math.abs((zone % 1) - 0.5) > 0.25 && past > -0.1 && past < -0.05 }) } },
  // 千眼的小孩：睡在媽媽前面，整條死路發綠光；浮在船頭上面，帶去給井主（牠一認出來就不出手）
  kid: { q: 'level=77&lord=10', size: 1440, lum: 1.5, go: (H) => { const G = H.lv.lord.gem; H.light(false); H.to(G.x - 24, G.y - 2, 1); H.run(1); H.frame(G.x - 5, G.y + 1, 80) } },
  'kid-tow': { q: 'level=2&lord=5', size: 1440, lum: 1.3, go: (H) => { const L = H.lv.lord; H.until(3.2); H.frame((H.w.sub.x + L.x) / 2, (H.w.sub.y + 3 + L.y) / 2, 92) } },
  charge: { q: 'train', show: '.volt', mark: 2.6, size: 1760, go: (H) => { H.at(1015); H.w.debugFault('volt=0.5'); H.run(1); H.sweep(1); H.frame(H.w.sub.x - 4, H.w.sub.y, 72) } },
}

/**
 * 修船的影片：go 先讓船壞掉，回傳每一小步要做的事（t：影片走了幾秒）。
 * 先停 WAIT 秒給人看清楚壞成什麼樣子才動手；動作比真的玩慢一點，看得清楚
 */
const kb = (go, opt) => ({ q: 'train', go, opt })
export const CLIPS = {
  'freeze-kb': kb((H) => {
    H.w.debugFault('freeze', 1)
    let at = 1.6
    return (t) => {
      const { F, w } = H
      if (t < at || Math.abs(F.qtePos(w.t) - F.qteAt) > 0.03) return
      H.press('space')
      at = t + 0.9
    }
  }, { keys: 'space' }),
  'freeze-touch': kb((H) => {
    H.w.debugFault('freeze', 1)
    let at = 1
    H.fx = 10
    H.fy = 6
    return (t) => {
      if (H.fon && t > at - 0.12) H.up()
      if (t < at) return
      at = t + 0.2
      H.down(10, 6)
    }
  }),
  'jam-kb': kb((H) => {
    H.w.debugFault('jam', 1)
    let at = 1.2
    return (t) => {
      if (t < at) return
      at = t + 0.7
      H.press(H.KEYS[H.F.seq[H.F.seqK]])
    }
  }, { keys: 'arrows' }),
  'jam-touch': kb((H) => {
    H.w.debugFault('jam', 1)
    let t0 = 1.2
    let d = null
    return (t) => {
      if (t < t0) return
      const e = t - t0
      if (!d) {
        d = [[-1, 0], [1, 0], [0, -1], [0, 1]][H.F.seq[H.F.seqK]]
        H.down(-40 * d[0], 30 - 40 * d[1])
      }
      const u = Math.min(1, e / 0.16)
      H.move((-40 + 85 * u) * d[0], 30 + (-40 + 85 * u) * d[1])
      if (e > 0.3) H.up()
      if (e > 0.75) {
        d = null
        t0 = t
      }
    }
  }),
  'power-kb': kb((H) => {
    H.w.debugFault('power', 3)
    let at = 1.2
    return (t) => {
      const { F, w } = H
      if (t < at || Math.abs(F.qtePos(w.t) - F.qteAt) > 0.03) return
      H.press('space')
      at = t + 0.6
    }
  }, { keys: 'space' }),
  'power-touch': kb((H) => {
    H.w.debugFault('power', 3)
    return (t) => { if (t > 1.2 && !H.fon) H.down(10, 6) }
  }),
  'prop-kb': kb((H) => {
    H.w.debugFault('prop', 1)
    let at = 1.2
    return (t) => {
      const { F, w } = H
      if (!F.spinning) {
        if (t > at) H.hold('space')
      } else if (F.spinOf(w.t) >= F.spinAt) {
        H.release('space')
        at = t + 0.8
      }
    }
  }, { keys: 'space' }),
  'prop-touch': kb((H) => {
    H.w.debugFault('prop', 1)
    let at = 1.2
    H.fx = 10
    H.fy = 6
    return (t) => {
      const { F, w } = H
      if (!F.spinning) {
        if (t > at) H.down(10, 6)
      } else if (F.spinOf(w.t) >= F.spinAt) {
        H.up()
        at = t + 0.8
      }
    }
  }),
  'shock-kb': kb((H) => {
    H.w.debugFault('shock', 1)
    let at = 1.2
    return (t) => {
      if (t < at || H.F.bootNext < 0) return
      const r = H.F.bootR
      H.press(H.KEYS[H.F.bootNext])
      at = t + (H.F.bootR !== r ? 0.9 : 0.36)
    }
  }, { keys: 'arrows' }),
  'shock-touch': kb((H) => {
    H.w.debugFault('shock', 1)
    return H.tracer(H, 1.2)
  }),
  // 船底裂開：只有三條裂縫，照順序一條一條補（手腳快的話不會斷電，不用點火）
  'belly-kb': kb((H) => {
    H.w.debugFault('belly', 1)
    let at = 1
    return (t) => {
      const { F, w } = H
      H.cap('三條裂縫')
      const i = F.weldOn(w.t)
      if (t < at || i < 0 || Math.abs(F.qtePos(w.t) - F.weldAt[i]) > 0.035) return
      H.press('space')
      at = t + 0.12
    }
  }, { keys: 'space' }),
  'belly-touch': kb((H) => {
    H.w.debugFault('belly', 1)
    let spot = -1
    let t0 = 1
    return (t) => {
      const { F } = H
      H.cap('三條裂縫：左右來回')
      if (t < t0) return
      if (F.spotK !== spot) {
        t0 = t + (spot < 0 ? 0 : 0.35)
        spot = F.spotK
        H.up()
        H.t1 = t0
        if (t < t0) return
      }
      const [cx, cy] = H.spot(Math.min(2, spot))
      const x = cx - 36 * Math.cos((t - H.t1) * Math.PI / 0.24)
      if (!H.fon) H.down(x, cy)
      else H.move(x, cy)
    }
  }),
  'breach-kb': kb((H) => {
    H.w.debugFault('breach', 1)
    let at = 1
    return (t) => {
      const { F, w } = H
      if (F.igniting && F.ignBoot) {
        H.cap('斷電了：輸入方向')
        if (t < at || F.bootNext < 0) return
        const r = F.bootR
        H.press(H.KEYS[F.bootNext])
        at = t + (F.bootR !== r ? 0.8 : 0.3)
      } else if (F.igniting) {
        H.cap('發動：到亮的那段放開')
        if (!F.spinning) {
          if (t > at) H.hold('space')
        } else if (F.spinOf(w.t) >= F.spinAt) {
          H.release('space')
          at = t + 0.8
        }
      } else {
        H.cap(F.spotK === 0 ? '先補大洞' : '再補兩條裂縫')
        const i = F.weldOn(w.t)
        if (t < at || i < 0 || Math.abs(F.qtePos(w.t) - F.weldAt[i]) > 0.035) return
        H.press('space')
        at = t + 0.12
      }
    }
  }, { keys: 'all' }),
  'breach-touch': kb((H) => {
    H.w.debugFault('breach', 1)
    let spot = -1
    let t0 = 1
    let trace = null
    let at = 0
    return (t, h) => {
      const { F, w } = H
      if (F.igniting && F.ignBoot) {
        H.cap('點火：照圖一筆畫')
        if (!trace) {
          H.up()
          trace = H.tracer(H, t + 0.7)
        }
        trace(t, h)
        at = t + 0.7
      } else if (F.igniting) {
        H.cap('發動：變綠色放開')
        if (!F.spinning) {
          if (H.fon) H.up()
          if (t > at) H.down(10, 40)
        } else if (F.spinOf(w.t) >= F.spinAt) {
          H.up()
          at = t + 0.8
        }
      } else {
        H.cap(F.spotK === 0 ? '補大洞：一直畫圈' : '補裂縫：左右來回')
        if (t < t0) return
        if (F.spotK !== spot) {
          spot = F.spotK
          t0 = t + (spot > 0 ? 0.35 : 0)
          H.up()
          H.t1 = t0
          if (t < t0) return
        }
        const [cx, cy] = H.spot(Math.min(2, spot))
        const e = t - H.t1
        const a = spot === 0 ? -Math.PI / 2 + e * Math.PI * 2 / 0.95 : e * Math.PI / 0.24
        const x = spot === 0 ? cx + 44 * Math.cos(a) : cx - 36 * Math.cos(a)
        const y = spot === 0 ? cy + 44 * Math.sin(a) : cy
        if (!H.fon) H.down(x, y)
        else H.move(x, y)
      }
    }
  }),
}
