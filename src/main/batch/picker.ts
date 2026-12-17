export interface PickerCandidate {
  id: string
  key: string
}

export interface PickerResult {
  cancelled: boolean
  selected: PickerCandidate[]
}

function scriptPayload(candidates: PickerCandidate[], selected: PickerCandidate[]): string {
  return JSON.stringify({
    candidates: candidates.map((item) => ({ id: String(item.id), key: item.key })),
    selected: selected.map((item) => ({ id: String(item.id), key: item.key }))
  })
}

export function buildPickerScript(
  candidates: PickerCandidate[],
  selected: PickerCandidate[]
): string {
  const payload = scriptPayload(candidates, selected)
  return `(function () {
  var input = ${payload};
  var app = window.app || (window.comfyAPI && window.comfyAPI.app && window.comfyAPI.app.app);
  if (!app || !app.canvas || !app.graph || !app.canvas.canvas) {
    return Promise.resolve(JSON.stringify({ error: '当前窗口没有可用的 ComfyUI 工作流' }));
  }
  var canvas = app.canvas;
  var canvasEl = canvas.canvas;
  var palette = ['#60a5fa', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb7185', '#22d3ee', '#fb923c'];
  var sep = '\\u0000';
  var keyOf = function (id, key) { return String(id) + sep + String(key); };
  var byKey = {};
  var orderedKeys = [];
  for (var i = 0; i < input.candidates.length; i++) {
    var c = input.candidates[i];
    var k = keyOf(c.id, c.key);
    if (!byKey[k]) {
      byKey[k] = c;
      orderedKeys.push(k);
    }
  }
  var chosen = [];
  for (var j = 0; j < input.selected.length; j++) {
    var s = input.selected[j];
    var sk = keyOf(s.id, s.key);
    if (byKey[sk] && chosen.indexOf(sk) === -1) chosen.push(sk);
  }
  var state = { active: true, hovered: null, rects: [], nodes: {}, raf: 0 };
  var overlay = document.createElement('div');
  overlay.id = 'artify-batch-picker-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147482000;';
  var toolbar = document.createElement('div');
  toolbar.id = 'artify-batch-picker-toolbar';
  toolbar.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);display:flex;align-items:center;gap:14px;padding:12px 16px;border-radius:14px;background:rgba(18,22,30,.96);color:#f3f4f6;border:1px solid rgba(125,211,252,.5);box-shadow:0 14px 40px rgba(0,0,0,.5);z-index:2147483000;pointer-events:auto;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:13px;line-height:1.4;';
  var titleEl = document.createElement('div');
  titleEl.style.cssText = 'font-size:14px;font-weight:700;white-space:nowrap;';
  titleEl.textContent = '选择批量参数';
  var countEl = document.createElement('span');
  countEl.style.cssText = 'color:#7dd3fc;font-weight:600;white-space:nowrap;';
  var hintEl = document.createElement('span');
  hintEl.style.cssText = 'color:rgba(243,244,246,.62);white-space:nowrap;';
  hintEl.textContent = '点击节点输入项选中或取消 · Enter 完成 · Esc 取消';
  var finishBtn = document.createElement('button');
  finishBtn.type = 'button';
  finishBtn.textContent = '完成';
  finishBtn.style.cssText = 'border:0;border-radius:8px;padding:7px 16px;background:#3b82f6;color:#fff;font-weight:600;cursor:pointer;white-space:nowrap;';
  var cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.textContent = '取消';
  cancelBtn.style.cssText = 'border:1px solid rgba(255,255,255,.2);border-radius:8px;padding:7px 14px;background:rgba(255,255,255,.06);color:#e5e7eb;cursor:pointer;white-space:nowrap;';
  toolbar.appendChild(titleEl);
  toolbar.appendChild(countEl);
  toolbar.appendChild(hintEl);
  toolbar.appendChild(finishBtn);
  toolbar.appendChild(cancelBtn);
  document.body.appendChild(overlay);
  document.body.appendChild(toolbar);
  var previousClick = canvas.processWidgetClick;
  var previousCursor = canvasEl.style.cursor;
  function hexToRgba(hex, alpha) {
    var value = hex.replace('#', '');
    var r = parseInt(value.slice(0, 2), 16);
    var g = parseInt(value.slice(2, 4), 16);
    var b = parseInt(value.slice(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }
  function colorFor(key) {
    var index = chosen.indexOf(key);
    if (index === -1) return '#38bdf8';
    return palette[index % palette.length];
  }
  function updateToolbar() {
    countEl.textContent = '已选 ' + chosen.length + ' 项';
    finishBtn.style.opacity = chosen.length === 0 ? '0.78' : '1';
  }
  function computeRects() {
    var rects = [];
    var canvasRect = canvasEl.getBoundingClientRect();
    var domKeys = {};
    var domNodes = document.querySelectorAll('[data-node-id]');
    for (var di = 0; di < domNodes.length; di++) {
      var domNode = domNodes[di];
      var domNodeId = domNode.getAttribute('data-node-id');
      if (domNodeId === null || domNodeId === '') continue;
      var domWidgets = domNode.querySelectorAll('[data-testid="node-widget"][data-widget-name]');
      for (var dwi = 0; dwi < domWidgets.length; dwi++) {
        var domWidget = domWidgets[dwi];
        var domWidgetName = domWidget.getAttribute('data-widget-name');
        var domKey = keyOf(domNodeId, domWidgetName);
        if (!byKey[domKey] || domKeys[domKey]) continue;
        if (domWidget.getAttribute('data-widget-type') === 'button') continue;
        var domRect = domWidget.getBoundingClientRect();
        if (domRect.width < 12 || domRect.height < 6) continue;
        if (domRect.right < canvasRect.left || domRect.left > canvasRect.right || domRect.bottom < canvasRect.top || domRect.top > canvasRect.bottom) continue;
        domKeys[domKey] = true;
        rects.push({
          key: domKey,
          nodeId: String(domNodeId),
          widgetName: domWidgetName,
          label: (domNode.getAttribute('data-node-type') || '节点') + ' · ' + domWidgetName,
          left: domRect.left,
          top: domRect.top,
          width: domRect.width,
          height: domRect.height
        });
      }
    }
    var ds = canvas.ds || { scale: 1, offset: [0, 0] };
    var scale = ds.scale || 1;
    var offset = ds.offset || [0, 0];
    var nodes = app.graph._nodes || [];
    for (var ni = 0; ni < nodes.length; ni++) {
      var node = nodes[ni];
      if (node.flags && node.flags.collapsed) continue;
      var widgets = node.widgets || [];
      for (var wi = 0; wi < widgets.length; wi++) {
        var widget = widgets[wi];
        var key = keyOf(node.id, widget.name);
        var candidate = byKey[key];
        if (!candidate || domKeys[key]) continue;
        if (widget.type === 'button') continue;
        if (typeof node.isWidgetVisible === 'function' && !node.isWidgetVisible(widget)) continue;
        var widgetY = widget.last_y !== undefined ? widget.last_y : widget.y;
        if (widgetY === undefined || widgetY === null) continue;
        var widgetWidth = widget.width || node.size[0];
        var height = widget.computedHeight || (widget.computeSize ? widget.computeSize(node.size[0])[1] : widget.height) || 20;
        var left = canvasRect.left + (node.pos[0] + 6 + offset[0]) * scale;
        var top = canvasRect.top + (node.pos[1] + widgetY + offset[1]) * scale;
        var width = (widgetWidth - 12) * scale;
        var h = height * scale;
        if (width < 12 || h < 6) continue;
        if (left + width < canvasRect.left || left > canvasRect.right || top + h < canvasRect.top || top > canvasRect.bottom) continue;
        rects.push({
          key: key,
          nodeId: String(node.id),
          widgetName: widget.name,
          label: (node.title || node.type || '节点') + ' · ' + widget.name,
          left: left,
          top: top,
          width: width,
          height: h
        });
      }
    }
    return rects;
  }
  function updateStyles() {
    for (var i = 0; i < state.rects.length; i++) {
      var rect = state.rects[i];
      var entry = state.nodes[rect.key];
      if (!entry) continue;
      var selectedIndex = chosen.indexOf(rect.key);
      var selected = selectedIndex !== -1;
      var hovered = state.hovered === rect.key;
      var borderColor = selected ? colorFor(rect.key) : hovered ? '#38bdf8' : 'rgba(125,211,252,.62)';
      entry.el.style.borderWidth = selected || hovered ? '2px' : '1px';
      entry.el.style.borderStyle = selected ? 'solid' : 'dashed';
      entry.el.style.borderColor = borderColor;
      entry.el.style.background = selected ? hexToRgba(colorFor(rect.key), 0.18) : hovered ? 'rgba(56,189,248,.16)' : 'rgba(56,189,248,.04)';
      entry.el.style.boxShadow = selected ? '0 0 0 2px ' + hexToRgba(colorFor(rect.key), 0.28) : hovered ? '0 0 0 2px rgba(56,189,248,.28)' : 'none';
      entry.badge.textContent = selected ? String(selectedIndex + 1) : '+';
      entry.badge.style.background = selected ? colorFor(rect.key) : hovered ? '#38bdf8' : 'rgba(15,23,42,.88)';
      entry.badge.style.color = selected || hovered ? '#0b1220' : '#7dd3fc';
      entry.badge.style.border = selected || hovered ? 'none' : '1px solid rgba(125,211,252,.55)';
      entry.badge.style.opacity = selected || hovered ? '1' : '.7';
      entry.el.title = selected ? rect.label + ' · 已选 #' + (selectedIndex + 1) : rect.label + ' · 点击选择';
    }
    updateToolbar();
  }
  function renderOverlay() {
    if (!state.active) return;
    var rects = computeRects();
    var seen = {};
    for (var i = 0; i < rects.length; i++) {
      var rect = rects[i];
      seen[rect.key] = true;
      var entry = state.nodes[rect.key];
      if (!entry) {
        var el = document.createElement('div');
        el.className = 'artify-batch-picker-target';
        el.setAttribute('data-artify-picker-widget', rect.nodeId + '.' + rect.widgetName);
        el.style.cssText = 'position:fixed;pointer-events:auto;cursor:pointer;box-sizing:border-box;border-radius:7px;transition:background .08s,border-color .08s,box-shadow .08s;';
        let targetKey = rect.key;
        el.addEventListener('pointerdown', function (event) {
          event.stopPropagation();
          event.stopImmediatePropagation();
        });
        el.addEventListener('click', function (event) {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          if (state.active) toggle(targetKey);
        });
        var badge = document.createElement('span');
        badge.style.cssText = 'position:absolute;right:-9px;top:-10px;min-width:20px;height:20px;padding:0 4px;box-sizing:border-box;border-radius:10px;display:flex;align-items:center;justify-content:center;font:700 12px/1 system-ui,-apple-system,sans-serif;';
        el.appendChild(badge);
        overlay.appendChild(el);
        entry = { el: el, badge: badge };
        state.nodes[rect.key] = entry;
      }
      entry.el.style.left = rect.left + 'px';
      entry.el.style.top = rect.top + 'px';
      entry.el.style.width = rect.width + 'px';
      entry.el.style.height = rect.height + 'px';
      entry.el.style.display = 'block';
      entry.label = rect.label;
    }
    for (var key in state.nodes) {
      if (!seen[key]) state.nodes[key].el.style.display = 'none';
    }
    state.rects = rects;
    updateStyles();
    state.raf = requestAnimationFrame(renderOverlay);
  }
  function toggle(key) {
    var index = chosen.indexOf(key);
    if (index === -1) chosen.push(key);
    else chosen.splice(index, 1);
    updateStyles();
  }
  canvas.processWidgetClick = function (event, node, widget) {
    if (state.active && node && widget) {
      var key = keyOf(node.id, widget.name);
      if (byKey[key] && widget.type !== 'button') {
        if (event && event.preventDefault) event.preventDefault();
        if (event && event.stopPropagation) event.stopPropagation();
        toggle(key);
        return;
      }
    }
    return previousClick.apply(this, arguments);
  };
  function findHovered(x, y) {
    for (var i = 0; i < state.rects.length; i++) {
      var r = state.rects[i];
      if (x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height) return r.key;
    }
    return null;
  }
  function onPointerMove(event) {
    if (!state.active) return;
    var hovered = findHovered(event.clientX, event.clientY);
    if (hovered !== state.hovered) {
      state.hovered = hovered;
      canvasEl.style.cursor = hovered ? 'pointer' : previousCursor;
      updateStyles();
    }
  }
  var resolveDone;
  var settle = new Promise(function (resolve) { resolveDone = resolve; });
  function onKeyDown(event) {
    if (!state.active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      finish(true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopImmediatePropagation();
      finish(false);
    }
  }
  function stopButton(event) {
    event.stopPropagation();
    if (event.type === 'pointerdown' && event.preventDefault) event.preventDefault();
  }
  finishBtn.addEventListener('pointerdown', stopButton);
  cancelBtn.addEventListener('pointerdown', stopButton);
  finishBtn.addEventListener('click', function (event) { event.stopPropagation(); finish(false); });
  cancelBtn.addEventListener('click', function (event) { event.stopPropagation(); finish(true); });
  window.addEventListener('mousemove', onPointerMove, true);
  window.addEventListener('keydown', onKeyDown, true);
  function cleanup() {
    state.active = false;
    if (state.raf) cancelAnimationFrame(state.raf);
    window.removeEventListener('mousemove', onPointerMove, true);
    window.removeEventListener('keydown', onKeyDown, true);
    canvas.processWidgetClick = previousClick;
    canvasEl.style.cursor = previousCursor;
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    if (toolbar.parentNode) toolbar.parentNode.removeChild(toolbar);
  }
  function finish(cancelled) {
    if (!state.active) return;
    cleanup();
    var selected = [];
    if (!cancelled) {
      for (var i = 0; i < chosen.length; i++) {
        var key = chosen[i];
        var found = byKey[key];
        if (found) selected.push({ id: found.id, key: found.key });
      }
    }
    resolveDone(JSON.stringify({ cancelled: cancelled, selected: selected }));
  }
  updateToolbar();
  state.raf = requestAnimationFrame(renderOverlay);
  return settle;
})()`
}
