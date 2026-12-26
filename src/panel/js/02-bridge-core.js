      function sendRpcRequest(method, params = {}, timeoutMs = RPC_TIMEOUT_MS, lookup = null) {
        if (disposed) return Promise.reject(new Error("面板已关闭"));
        const id = rpcId++;
        if (lookup) lookup.requestId = id;
        const payload = { jsonrpc: "2.0", id, method, params };
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pendingRpc.delete(id);
            reject(new Error(`请求超时 (${method})，请稍后刷新面板核对执行结果。`));
          }, timeoutMs);
          pendingRpc.set(id, { resolve, reject, timer });
          try {
            window.parent.postMessage(payload, hostOrigin || "*");
          } catch (err) {
            clearTimeout(timer);
            pendingRpc.delete(id);
            reject(err);
          }
        });
      }

      function sendRpcNotification(method, params = {}) {
        if (!disposed) window.parent.postMessage({ jsonrpc: "2.0", method, params }, hostOrigin || "*");
      }

      function isPanelState(data) {
        return data && typeof data === "object" &&
          ["activeRun", "configStatus", "recentRuns", "basket"].some((key) => Object.hasOwn(data, key));
      }

      function reportActionError(err) {
        if (disposed || (err && typeof err === "object" && actionErrors.has(err))) return;
        if (err && typeof err === "object") actionErrors.add(err);
        showBanner(err?.message || String(err), "error");
      }

      // EventTarget does not consume rejected promises returned by async listeners.
      function onAction(target, type, handler) {
        const isButton = type === "click" && target?.tagName === "BUTTON";
        let pending = false;
        target?.addEventListener(type, async (event) => {
          if (pending) return;
          if (isButton) {
            pending = true;
            target.setAttribute("aria-busy", "true");
          }
          try {
            await handler(event);
          } catch (err) {
            reportActionError(err);
          } finally {
            if (isButton) {
              pending = false;
              target.setAttribute("aria-busy", "false");
            }
          }
        });
      }
