import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { reportProfiles, profileTables, printReport, workbook } from "../src/utils/profile-report.js";

const profiles = reportProfiles([
  { library:"personal", name:"A & B", id:"x", metadata:{ pantySize:"M", pantySizeInferred:true } },
  { library:"personal", name:"A & B", id:"x", metadata:{ braSize:"32B" } },
  { library:"performers", name:"A & B", id:"y" },
  { library:"celebrities", name:"C", id:"z" }
],v=>v);
assert.equal(profiles.length,3);
const helpers = {
  birthday:()=> "1990-01-02", age:()=>36, details:m=>m, fields:[],
  draft:()=>({customFacts:[{label:"Test",value:"<script>"}],notes:"=1+1"})
};
const tables = profileTables(profiles,[
  {profileId:"y",profileName:"A & B",tier:"Test",campusAssignment:"West",occupations:["A","B"]},
  {profileName:"C",profileDecorationsVisible:false,tier:"Hidden"}
],helpers);
assert.equal(profileTables(profiles,null,helpers).length,4);
assert.equal(tables.length,5);
assert.ok(tables.every(t=>t.rows.length===4 && t.rows.every(r=>r.length===t.rows[0].length)));
assert.equal(tables[2].rows[1][2],"32B");
assert.equal(tables[2].rows[1][5],"M (estimated)");
assert.equal(tables[2].rows[2][5],"");
assert.deepEqual(tables[4].rows.map(r=>r[2]),["Tier","","Test",""]);
assert.equal(tables[4].rows[2][4],"A, B");
const html = printReport(tables,"2026-12-30");
assert.ok(html.includes("&lt;script&gt;") && !html.includes("<script>"));
const bytes = workbook(tables);
const files = unzipSync(bytes);
assert.equal(Object.keys(files).length,9);
const facts = strFromU8(files["xl/worksheets/sheet4.xml"]);
assert.ok(facts.includes("=1+1") && facts.includes("A &amp; B") && !facts.includes("<f>"));
assert.ok(strFromU8(files["xl/worksheets/sheet1.xml"]).includes("<v>36</v>"));
console.log("Profile report checks passed");
