import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { jsx, jsxs, Fragment } from 'react/jsx-runtime';
import ts from 'typescript';
import { safeListingLink } from '../src/pages/wholesaleAnalysisModel.ts';
const source = readFileSync(new URL('../src/pages/ListingPhotoAvailability.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function nodes(root,type){if(!root||typeof root!=='object')return [];if(Array.isArray(root))return root.flatMap(child=>nodes(child,type));return [...(root.type===type?[root]:[]),...nodes(root.props?.children,type)];}
function render(props){const exports={};runInNewContext(compiled,{exports,require:n=>n==='react/jsx-runtime'?{jsx,jsxs,Fragment}:n==='./wholesaleAnalysisModel'?{safeListingLink}:undefined});return exports.default(props);}
test('listing photos are never fabricated, source link is preferred, and fallback is clearly labeled',()=>{
 const tree=render({row:{listing_source_url:'https://listing.example/prop',listing_search_url:'https://search.example/prop'}});
 assert.equal(nodes(tree,'img').length,0);assert.equal(nodes(tree,'a').length,1);assert.equal(nodes(tree,'a')[0].props.href,'https://listing.example/prop');assert.match(nodes(tree,'a')[0].props.children,/supplied listing source/);
 const fallback=render({row:{listing_source_url:'javascript:alert(1)',listing_search_url:'https://search.example/prop'}});
 assert.equal(nodes(fallback,'a')[0].props.href,'https://search.example/prop');assert.match(nodes(fallback,'a')[0].props.children,/Search for the listing/);
 assert.equal(nodes(render({row:{listing_source_url:'javascript:alert(1)'}}),'a').length,0);
});
test('saved photo guidance distinguishes editable gallery from viewer',()=>{
 const editor=render({row:{},saved:true,editable:true});const viewer=render({row:{},saved:true,editable:false});
 assert.ok(nodes(editor,'p').some(p=>String(p.props.children).includes('permission to reuse')));
 assert.ok(nodes(viewer,'p').some(p=>String(p.props.children).includes('shared with this workspace')));
});
test('compact result card has no fabricated images and retains its approved listing link',()=>{
 const tree=render({row:{listing_search_url:'https://search.example/prop'},compact:true});
 assert.equal(nodes(tree,'img').length,0);
 assert.ok(tree.props.className.includes('listing-photo-compact'));
 assert.equal(nodes(tree,'a')[0].props.href,'https://search.example/prop');
 assert.match(nodes(tree,'a')[0].props.children,/Find photos/);
 assert.match(nodes(tree,'strong')[0].props.children,/photos unavailable/);
});
