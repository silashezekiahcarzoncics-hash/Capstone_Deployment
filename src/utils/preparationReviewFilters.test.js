import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewOptions, filterReviewRows, toggleReviewValue, reconcilePublishedCategories } from './preparationReviewFilters.js';
const products = [{rawProductName:'Perfume seal',category:'Cap Seal – Perfume & Cosmetics',status:'Mapped'}, {rawProductName:'Food jar seal',category:'Cap Seal – Food Jars',status:'Mapped'}, {rawProductName:'Odd product',category:'Other / Unclassified',status:'Review'}, {rawProductName:'General film',category:'General-Purpose Shrink Wrap / Cap Seal',status:'Mapped'}];
test('category options come from the current review rows including custom categories',()=>{
 assert.equal(reviewOptions(products,'category').length,4); assert.ok(reviewOptions(products,'category').includes('Cap Seal – Food Jars')); assert.deepEqual(reviewOptions([], 'category'),[]);
});
test('category checklist combines with status and case-insensitive raw-name search',()=>{
 assert.deepEqual(filterReviewRows(products,{status:'mapped',search:'SEAL',fields:['rawProductName'],selections:{category:['Cap Seal – Food Jars','Other / Unclassified']}}),[products[1]]);
 assert.deepEqual(filterReviewRows(products,{status:'review',selections:{category:null}}),[products[2]]);
});
test('all, none and multi-selection are distinct, and no source records are changed',()=>{
 const original=JSON.stringify(products), options=reviewOptions(products,'category');
 assert.deepEqual(filterReviewRows(products,{selections:{category:null}}),products);
 assert.deepEqual(filterReviewRows(products,{selections:{category:[]}}),[]);
 assert.equal(toggleReviewValue(null,options,options[0]).length,3);
 assert.deepEqual(toggleReviewValue([options[0]],options,options[0]),[]);
 assert.equal(toggleReviewValue(options.slice(1),options,options[0]),null);
 assert.equal(JSON.stringify(products),original);
});
test('geographic checklists intersect region, province, status and search',()=>{
 const rows=[{region:'NCR',province:'Manila',rawCity:'Manila',status:'Mapped'},{region:'South Luzon',province:'Cavite',rawCity:'Cavite',status:'Mapped'},{region:'South Luzon',province:'Laguna',rawCity:'Laguna',status:'Mapped'},{region:'',province:null,status:'Review'}];
 assert.deepEqual(filterReviewRows(rows,{status:'mapped',search:'cavite',fields:['rawCity'],selections:{region:['South Luzon'],province:['Cavite','Laguna']}}),[rows[1]]);
 assert.deepEqual(filterReviewRows(rows,{status:'review',selections:{region:['Unclassified'],province:['Unclassified']}}),[rows[3]]);
 assert.equal(filterReviewRows(rows,{selections:{region:['NCR'],province:['Laguna']}}).length,0);
});
test('publication refresh removes obsolete choices without replacing surviving selections',()=>{
 const fresh=['Cap Seal – Food Jars','Bottle / Container'];
 assert.deepEqual(reconcilePublishedCategories(['Shrink Wrap / Cap Seal','Bottle / Container'],fresh),['Bottle / Container']);
 assert.equal(reconcilePublishedCategories(['Shrink Wrap / Cap Seal'],fresh),null);
 assert.equal(reconcilePublishedCategories(null,fresh),null);assert.deepEqual(reconcilePublishedCategories([],fresh),[]);
 assert.deepEqual(reconcilePublishedCategories(['Old'],undefined),['Old']);
});
