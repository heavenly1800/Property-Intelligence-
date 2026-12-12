import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { jsx, jsxs } from "react/jsx-runtime";
import ts from "typescript";

const source = readFileSync(new URL("../src/components/auth/ProtectedRoute.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});

function renderRoute(auth) {
  const exports = {};
  const modules = {
    "react/jsx-runtime": { jsx, jsxs },
    react: { useState: (initial) => [initial, () => {}] },
    "react-router-dom": { Navigate: () => null },
    "../../context/AuthContext": { useAuth: () => auth },
    "../../services/authService": {},
  };
  runInNewContext(outputText, { exports, require: (name) => modules[name] });
  return exports.default({ children: "workspace" });
}

const signedIn = {
  session: {},
  loading: false,
  organizations: [],
  organizationsLoading: false,
  organizationsError: null,
};

test("failed organization lookup offers retry instead of workspace creation", async () => {
  let retries = 0;
  const page = renderRoute({
    ...signedIn,
    organizationsError: "Request failed",
    refreshOrganizations: async () => {
      retries++;
      throw new Error("Still unavailable");
    },
  });
  const [heading, , retry] = page.props.children.props.children;
  assert.equal(heading.props.children, "Unable to load organizations");
  assert.equal(retry.props.children, "Retry");
  retry.props.onClick();
  await Promise.resolve();
  assert.equal(retries, 1);
});

test("workspace creation requires a completed, empty lookup", () => {
  assert.equal(renderRoute({ ...signedIn, organizationsLoading: true }).props.children.props.children, "Loading organizations…");
  assert.equal(renderRoute(signedIn).props.children.props.children[0].props.children, "Create your organization");
  assert.equal(renderRoute({ ...signedIn, organizations: [{ organization_id: nilOrganization }] }), "workspace");
});

const nilOrganization = "00000000-0000-0000-0000-000000000000";

test("a sole nil-ID workspace replaces stale selection and sets the owner role", async () => {
  const source = readFileSync(new URL("../src/context/AuthContext.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const session = { access_token: "test-session" };
  let selected = "stale";
  let index = 0;
  const state = [];
  const exports = {};
  const modules = {
    "react/jsx-runtime": { jsx },
    react: {
      createContext: () => ({ Provider: () => null }),
      useCallback: (fn) => fn,
      useEffect: () => {},
      useState: (initial) => {
        const slot = index++;
        if (!(slot in state)) state[slot] = typeof initial === "function" ? initial() : initial;
        return [state[slot], (value) => { state[slot] = value; }];
      },
    },
    "../services/authService": {
      getOrganizations: async () => [{ organization_id: nilOrganization, role: "owner", status: "active" }],
    },
    "../services/authStorage": {
      getSession: () => session,
      getSelectedOrganization: () => selected,
      setSelectedOrganization: (value) => { selected = value; },
    },
  };
  runInNewContext(outputText, { exports, require: (name) => modules[name] });
  const render = () => {
    index = 0;
    return exports.AuthProvider({ children: "workspace" }).props.value;
  };
  await render().refreshOrganizations();
  const auth = render();
  assert.equal(auth.organizationId, nilOrganization);
  assert.equal(selected, nilOrganization);
  assert.equal(auth.role, "owner");
  assert.equal(auth.organizationsLoading, false);
});
