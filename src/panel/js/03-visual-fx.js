      // The canvas refracts a procedural light field. The DOM retains the text, hit areas and focus.
      function installNavLens() {
        const canvas = document.getElementById("navLens");
        if (!window.matchMedia || !canvas.getContext || !window.ResizeObserver) return;
        const nav = canvas.parentElement;
        const staticMode = matchMedia("(min-width: 1024px), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (forced-colors: active)");
        let gl, program, sizeLoc, lensLoc, colorLoc, frame, last;
        let width, height, radius, halfWidth, dark;
        let x, target, pressure = 0, pressed = 0, light = 0, pointer = 0;
        function init() {
          gl = canvas.getContext("webgl2", { alpha: true, antialias: false, failIfMajorPerformanceCaveat: true });
          if (!gl) return false;
          program = gl.createProgram();
          function compile(type, source) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
            gl.deleteShader(shader);
          }
          compile(gl.VERTEX_SHADER, `#version 300 es
            out vec2 uv;
            void main() {
              uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
              gl_Position = vec4(uv * 2. - 1., 0., 1.);
            }`);
          compile(gl.FRAGMENT_SHADER, `#version 300 es
            precision highp float;
            in vec2 uv;
            uniform vec2 size;
            uniform vec4 lens;
            uniform vec2 light;
            out vec4 pixel;
            float field(vec2 p) {
              return .5 + .27 * sin(p.x * .05 + p.y * .09) + .23 * cos(p.y * .26 - p.x * .025);
            }
            void main() {
              vec2 p = uv * size - vec2(lens.x, size.y * .5);
              float r = lens.z;
              vec2 q = abs(p) - vec2(lens.y, size.y * .5 - 4.) + r + lens.w * 1.5;
              vec2 side = max(q, 0.);
              float distanceToRim = r - length(side) - min(max(q.x, q.y), 0.);
              if (distanceToRim < -1.) { pixel = vec4(0.); return; }
              float bevel = exp(-max(0., distanceToRim) * .27);
              vec2 normal = sign(p) * side / max(length(side), .001) * .95 * bevel;
              vec3 ray = refract(vec3(0., 0., -1.), vec3(normal, sqrt(1. - dot(normal, normal))), .69);
              vec2 offset = 42. * ray.xy;
              vec2 pos = vec2(uv.x * size.x - light.x, p.y);
              vec3 color = vec3(field(pos + offset * .96), field(pos + offset), field(pos + offset * 1.04));
              float gloss = pow(max(0., dot(normal, vec2(-.55, .82))), 2.6);
              vec3 glass = mix(vec3(.994, .990, .980), vec3(.235, .225, .208), light.y);
              glass += (color - .5) * (.035 + bevel * .16) + gloss * .42 - .05 * bevel;
              float a = smoothstep(-.6, .75, distanceToRim) * .94;
              pixel = vec4(glass * a, a);
            }`);
          gl.linkProgram(program);
          if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
          gl.useProgram(program);
          sizeLoc = gl.getUniformLocation(program, "size");
          lensLoc = gl.getUniformLocation(program, "lens");
          colorLoc = gl.getUniformLocation(program, "light");
          return true;
        }
        function paint(now) {
          frame = 0;
          const t = 1 - Math.exp(-Math.min(now - last || 16, 40) / 52);
          last = now;
          x += (target - x) * t;
          pressure += (pressed - pressure) * t;
          light += (pointer - light) * t;
          gl.uniform2f(sizeLoc, width, height);
          gl.uniform4f(lensLoc, x, halfWidth, radius, pressure);
          gl.uniform2f(colorLoc, light, dark);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          if (Math.abs(x - target) + Math.abs(pressure - pressed) + Math.abs(light - pointer) > .08) schedule();
        }
        function schedule() {
          if (!frame && nav.classList.contains("optical")) frame = requestAnimationFrame(paint);
        }
        function reset() {
          cancelAnimationFrame(frame);
          frame = 0;
          nav.classList.remove("optical");
          canvas.hidden = true;
          const active = nav.querySelector(".active");
          if (staticMode.matches || !active?.offsetWidth || gl?.isContextLost()) return;
          if (!gl && !init()) { gl = null; return; }
          canvas.hidden = false;
          width = nav.clientWidth;
          height = nav.clientHeight;
          const dpr = Math.min(devicePixelRatio, 2);
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(height * dpr);
          gl.viewport(0, 0, canvas.width, canvas.height);
          halfWidth = active.offsetWidth / 2;
          radius = Math.min(height / 2 - 4, parseFloat(getComputedStyle(active).borderRadius));
          dark = Number(document.documentElement.dataset.theme === "dark");
          x = target = active.offsetLeft + halfWidth;
          pointer = light = x;
          nav.classList.add("optical");
          schedule();
        }
        nav.addEventListener("pointermove", e => {
          if (!staticMode.matches && gl) { pointer = e.clientX - nav.getBoundingClientRect().left; schedule(); }
        });
        nav.addEventListener("pointerdown", () => { pressed = 1; schedule(); });
        for (const type of ["pointerup", "pointercancel", "pointerleave"]) {
          nav.addEventListener(type, () => { pressed = 0; pointer = target; schedule(); });
        }
        new MutationObserver(() => {
          const active = nav.querySelector(".active");
          if (active) { target = active.offsetLeft + halfWidth; schedule(); }
        }).observe(nav, { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
        new MutationObserver(reset).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
        new ResizeObserver(reset).observe(nav);
        staticMode.addEventListener("change", reset);
        canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); reset(); });
        canvas.addEventListener("webglcontextrestored", () => { gl = null; reset(); });
      }

      // A small, deterministic two-ink landscape. No external image fetch in srcDoc.
      function drawLandscape() {
        const canvas = document.getElementById("landscape");
        const ctx = canvas.getContext?.("2d");
        if (!ctx) return;
        const styles = getComputedStyle(canvas);
        const ink = styles.color;
        const seal = styles.getPropertyValue("--seal").trim() || styles.getPropertyValue("--accent").trim();
        let seed = 231;
        const noise = () => (seed = 16807 * seed % 2147483647) / 2147483647;
        ctx.save();
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.scale(3, 3);
        ctx.fillStyle = seal;
        ctx.beginPath();
        ctx.arc(296, 44, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ctx.strokeStyle = ink;
        function line(x, y, dx, dy) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + dx, y + dy);
          ctx.stroke();
        }
        // Broken hatching follows each ridge. Paint the farthest relief first.
        function ridge(knots, density, tilt) {
          let rough = 0;
          for (let i = 1; i < knots.length; i++) {
            const [x0, y0] = knots[i - 1];
            const [x1, y1] = knots[i];
            for (let x = x0; x < x1; x += .5) {
              rough = rough * .95 + (noise() - .5) * 1.9;
              const y = y0 + (y1 - y0) * (x - x0) / (x1 - x0) + rough;
              ctx.globalAlpha = density * (.3 + noise() * .7);
              ctx.fillRect(x, y, .65, .75);
              for (let h = 0; h < 52; h += 1 + 3 * noise()) {
                ctx.globalAlpha = density * noise() * Math.exp(-h / 14);
                line(x + h * tilt, y + h, 2 * tilt, 2 + 1.5 * noise());
              }
            }
          }
        }
        ctx.lineWidth = .45;
        ridge([[0,116],[93,80],[126,84],[208,32],[222,40],[231,38],[293,82],[361,36],[380,49],[442,25],[480,43]], .38, -.65);
        ridge([[0,121],[98,94],[150,104],[247,60],[309,90],[357,63],[428,93],[480,75]], .46, .52);
        ridge([[127,126],[198,103],[220,104],[259,88],[278,91],[326,72],[400,101],[480,88]], .66, -.68);
        function pine(x, y, height) {
          ctx.lineWidth = Math.max(.45, height / 74);
          ctx.globalAlpha = .85;
          line(x, y, 0, -height);
          for (let n = 0; n < height * 2; n++) {
            const t = noise() * .85, side = n % 2 ? -1 : 1;
            const length = (.025 + t * .22) * height * (.3 + .7 * noise());
            const base = y - height * (1 - t);
            ctx.globalAlpha = .48 + noise() * .5;
            line(x, base, side * length, length * .58);
            for (let j = 0; j < 6; j++) {
              const d = noise() * length;
              line(x + d * side, base + d * .58, side * height * .035, -noise() * height * .047);
            }
          }
        }
        for (let x = 286; x < 484; x += 1 + noise() * 4) {
          const y = 127 - (x - 286) * .14 + Math.sin(x / 16) * 4;
          pine(x, y, noise() * 16 + 4);
          ctx.globalAlpha = .42;
          line(x, y - 4, 0, 123 - y);
        }
        pine(386, 116, 64);
        pine(414, 110, 93);
        pine(437, 111, 54);
        ctx.lineWidth = .5;
        for (let i = 0; i < 600; i++) {
          ctx.globalAlpha = noise() * .6;
          line(noise() * 480, 107 + noise() * 18, noise() * 22, 0);
        }
        ctx.restore();
      }

      // The host sandbox permits native dialogs but blocks window.confirm and form submissions.
      const confirmDialog = document.getElementById("confirmActionDialog");
      const acceptButton = document.getElementById("confirmActionAccept");
      let pendingConfirmation = null;
      document.getElementById("confirmActionCancel").addEventListener("click", () => confirmDialog.close("cancel"));
      acceptButton.addEventListener("click", () => confirmDialog.close("accept"));
      confirmDialog.addEventListener("close", () => {
        pendingConfirmation?.(!disposed && confirmDialog.returnValue === "accept");
        pendingConfirmation = null;
      });

      function confirmAction(title, message, action) {
        if (pendingConfirmation || disposed) return false;
        if (state.busy) {
          showBanner("请等当前操作完成后再试。", "info");
          return false;
        }
        document.getElementById("confirmActionTitle").textContent = title;
        document.getElementById("confirmActionMessage").textContent = message;
        acceptButton.textContent = action;
        confirmDialog.returnValue = ""; // Escape preserves the previous value unless reset.
        confirmDialog.showModal();
        return new Promise(resolve => { pendingConfirmation = resolve; });
      }

      const themeOverrides = new Set();
