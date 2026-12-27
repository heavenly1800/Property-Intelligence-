import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { jsx, jsxs, Fragment } from "react/jsx-runtime";
import ts from "typescript";

function compile(file) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
}

const ORG = "organization-test";
const PROP = "PROP 001";
const PHOTO = { media_id: "media-test", property_id: PROP, image_url: "https://private.example.test/signed?token=fixture",
  public_url: "https://untrusted.example.test/public", original_filename: "front.jpg", media_type: "image/jpeg",
  is_primary: true, analysis_status: "pending", sort_order: 0 };

function serviceFixture({ session = { access_token: "test-user-token" }, org = ORG } = {}) {
  const calls = [];
  const exports = {};
  const imports = {
    "../lib/config": { publicConfig: { apiUrl: "https://api.example.test" } },
    "./authStorage": { getSession: () => session, getSelectedOrganization: () => org },
  };
  const fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 200, json: async () => [PHOTO] };
  };
  runInNewContext(compile("../src/services/propertyMediaService.ts"), {
    exports, require: name => imports[name], fetch, Headers, FormData, File, encodeURIComponent,
  });
  return { calls, api: exports };
}

test("all media and condition summary requests carry authenticated organization scope", async () => {
  const { calls, api } = serviceFixture();
  await api.listPropertyMedia(PROP);
  await api.getPropertyConditionSummary(PROP);
  await api.getPhotoAnalysisCapability(PROP);
  await api.getPropertyMediaImageUrl(PROP, PHOTO.media_id);
  await api.updatePropertyMedia(PROP, PHOTO.media_id, { caption: "front" });
  await api.setPrimaryPropertyMedia(PROP, PHOTO.media_id);
  await api.deletePropertyMedia(PROP, PHOTO.media_id);
  await api.analyzePropertyMedia(PROP, PHOTO.media_id);
  await api.analyzeAllPropertyMedia(PROP);
  assert.equal(calls.length, 9);
  for (const { url, options } of calls) {
    assert.match(url, /\/properties\/PROP%20001\/media/);
    assert.equal(options.headers.get("Authorization"), "Bearer test-user-token");
    assert.equal(options.headers.get("X-Organization-ID"), ORG);
    assert.equal(options.cache, "no-store");
  }
  assert.match(calls[2].url, /\/analysis-capability$/);
  assert.match(calls[3].url, /\/image-url$/);
  assert.equal(calls[4].options.headers.get("Content-Type"), "application/json");
});

test("upload keeps browser multipart boundary and makes only one upload request", async () => {
  const { calls, api } = serviceFixture();
  const file = new File(["fixture"], "front.png", { type: "image/png" });
  await api.uploadPropertyMedia(PROP, file);
  assert.equal(calls.length, 1);
  const { url, options } = calls[0];
  assert.equal(url, "https://api.example.test/properties/PROP%20001/media");
  assert.equal(options.method, "POST");
  assert.equal(options.headers.get("Authorization"), "Bearer test-user-token");
  assert.equal(options.headers.get("X-Organization-ID"), ORG);
  assert.equal(options.headers.has("Content-Type"), false);
  assert.equal(options.body.get("file").name, "front.png");
});

test("missing session or organization never sends a request", async () => {
  for (const args of [{ session: null }, { org: null }]) {
    const { calls, api } = serviceFixture(args);
    await assert.rejects(api.listPropertyMedia(PROP), /Sign in and select an organization/);
    assert.equal(calls.length, 0);
  }
});

function galleryFixture(role, editable, { enabled = true, consent = true } = {}) {
  const calls = [], effects = [];
  const exports = {};
  const state = [`${ORG}:${PROP}`, [PHOTO], PHOTO, null, false, false, false, false, "", "", { enabled, max_batch_size: 12 }, "", false, "", `${ORG}:${PROP}`];
  let index = 0;
  const services = {
    listPropertyMedia: async (...args) => { calls.push(["list", ...args]); return [PHOTO]; },
    getPhotoAnalysisCapability: async (...args) => { calls.push(["capability", ...args]); return { enabled, max_batch_size: 12 }; },
    getPropertyMediaAnalysis: async (...args) => { calls.push(["readAnalysis", ...args]); return null; },
    analyzePropertyMedia: async (...args) => { calls.push(["analyze", ...args]); return {}; },
    analyzeAllPropertyMedia: async (...args) => { calls.push(["analyzeAll", ...args]); return { completed: 1, failed: 0 }; },
    deletePropertyMedia: async (...args) => { calls.push(["delete", ...args]); },
    setPrimaryPropertyMedia: async (...args) => { calls.push(["primary", ...args]); },
    updatePropertyMedia: async (...args) => { calls.push(["update", ...args]); },
    uploadPropertyMedia: async (...args) => { calls.push(["upload", ...args]); },
  };
  const imports = {
    react: {
      useState: initial => {
        const slot = index++;
        if (!(slot in state)) state[slot] = typeof initial === "function" ? initial() : initial;
        return [state[slot], value => { state[slot] = typeof value === "function" ? value(state[slot]) : value; }];
      },
      useRef: value => ({ current: value }),
      useCallback: callback => callback,
      useEffect: callback => { effects.push(callback); },
    },
    "react/jsx-runtime": { jsx, jsxs, Fragment },
    "../../context/AuthContext": { useAuth: () => ({ role, organizationId: ORG }) },
    "../../services/propertyMediaService": services,
  };
  runInNewContext(compile("../src/components/property-detail/PropertyMediaGallery.tsx"), {
    exports, require: name => imports[name], Event, window: { dispatchEvent() {}, confirm(message) { calls.push(["confirm", message]); return consent; } },
  });
  const tree = exports.default({ propertyId: PROP, editable });
  return { calls, effects, tree };
}

function nodes(root, type) {
  if (root == null || typeof root !== "object") return [];
  if (Array.isArray(root)) return root.flatMap(child => nodes(child, type));
  return [...(root.type === type ? [root] : []), ...nodes(root.props?.children, type)];
}

const buttonLabels = root => nodes(root, "button").map(button => button.props.children).filter(label => typeof label === "string");

test("viewer and owner with editable=false have no photo mutation or analysis controls", () => {
  for (const [role, editable] of [["viewer", true], ["owner", false]]) {
    const { calls, tree } = galleryFixture(role, editable);
    const labels = buttonLabels(tree);
    assert.ok(labels.includes("Refresh photo links"));
    for (const label of ["Analyze all photos","Analyze photo","Reanalyze photo","Set primary","Delete"]) assert.ok(!labels.includes(label));
    assert.equal(nodes(tree, "input").length, 0);
    assert.equal(calls.length, 0);
    const images = nodes(tree, "img");
    assert.ok(images.length > 0);
    for (const image of images) {
      assert.equal(image.props.src, PHOTO.image_url);
      assert.equal(image.props.referrerPolicy, "no-referrer");
    }
  }
});

test("owner upload and analyze are explicit controls, never analysis on photo-list mount", async () => {
  const { calls, effects, tree } = galleryFixture("owner", true);
  assert.ok(buttonLabels(tree).includes("Analyze photo"));
  assert.ok(buttonLabels(tree).includes("Analyze all photos"));
  assert.equal(nodes(tree, "input").filter(input => input.props.type === "file").length, 1);
  assert.equal(calls.length, 0);
  effects.forEach(effect => effect());
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, [["list", PROP], ["capability", PROP]]);
  const analyze = nodes(tree, "button").find(button => button.props.children === "Analyze photo");
  analyze.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(calls.filter(call => call[0] === "analyze").length, 1);
  assert.equal(calls.filter(call => call[0] === "analyzeAll").length, 0);
});

test("unconfigured AI and declined consent cannot send an analysis request", async () => {
  for (const options of [{ enabled: false }, { consent: false }]) {
    const { calls, tree } = galleryFixture("owner", true, options);
    const single = nodes(tree, "button").find(button => button.props.children === "Analyze photo");
    const all = nodes(tree, "button").find(button => button.props.children === "Analyze all photos");
    if (options.enabled === false) {
      assert.equal(single.props.disabled, true);
      assert.equal(all.props.disabled, true);
    }
    single.props.onClick(); all.props.onClick();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(calls.filter(call => call[0] === "analyze" || call[0] === "analyzeAll").length, 0);
    if (options.consent === false) assert.equal(calls.filter(call => call[0] === "confirm").length, 2);
  }
});

test("multiple permitted uploads are sequential, do not invoke AI, and remain separate from consent", async () => {
  const { calls, tree } = galleryFixture("owner", true);
  const input = nodes(tree, "input").find(input => input.props.type === "file");
  assert.equal(input.props.multiple, true);
  const file1 = new File(["fixture1"], "front.png", { type: "image/png" });
  const file2 = new File(["fixture2"], "back.png", { type: "image/png" });
  input.props.onChange({ target: { files: [file1, file2] }, currentTarget: { value: "file" } });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls.filter(call => call[0] === "upload"), [["upload", PROP, file1], ["upload", PROP, file2]]);
  assert.equal(calls.filter(call => call[0] === "analyze" || call[0] === "analyzeAll" || call[0] === "confirm").length, 0);
});
