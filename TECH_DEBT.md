# SkillLint — Technical Debt & Performance Ledger

Source crosscheck: 2026-11-08 WIB. The locations and removed lines match current source. Diffs are independent proposals, not applied changes or measured speedups.

---

## 1. Unshared `visited` Set Across Overlapping Input Roots in `discoverSkills()`

- **Location**: `src/lint.mjs` (lines `209-229`)
- **Category**: Filesystem Traversal Efficiency
- **Severity**: Medium

### Technical Analysis & Impact
In `discoverSkills` (`src/lint.mjs:209-229`), each entry in `paths` invokes `walk(target, exclude, found, new Set(), fsOps)` with a brand-new `visited` set instead of sharing a single `visited` set across the `discoverSkills` call. When callers pass overlapping input roots (e.g. `['skills', 'skills/sub']`), the subtree is traversed and `lstatSync`-ed multiple times before final deduplication.

### Proposed Patch (`diff`)
```diff
diff --git a/src/lint.mjs b/src/lint.mjs
--- a/src/lint.mjs
+++ b/src/lint.mjs
@@ -207,6 +207,7 @@
   const fsOps = resolveFsOps(options.fs);
   /** @type {Set<string>} */
   const found = new Set();
+  const visited = new Set();
 
   for (const input of paths) {
     const target = resolve(input);
@@ -225,7 +226,7 @@
     if (info.isFile() && basename(target) !== "SKILL.md") {
       throw createCodedError(`expected a SKILL.md file or a directory: ${input}`, "EUSAGE");
     }
-    walk(target, exclude, found, new Set(), fsOps);
+    walk(target, exclude, found, visited, fsOps);
   }
   return [...found].sort();
 }
```

### Verification
Run `node --test` and confirm overlapping input directory discovery performs a single traversal.

---

## 2. Multi-Pass Array Allocations and Call-Stack Spread `Math.min(...indents)` in `parseBlockScalar`

- **Location**: `src/frontmatter.mjs` (lines `214-220`)
- **Category**: Allocation & Stack-Frame Safety
- **Severity**: Medium

### Technical Analysis & Impact
`parseBlockScalar` (`src/frontmatter.mjs:214-220`) allocates two intermediate arrays (`.filter().map()`) and spreads `...indents` into `Math.min(...indents)` on the V8 call stack. Computing the minimum indentation in a single loop avoids both intermediate arrays and stack-spread limits.

### Proposed Patch (`diff`)
```diff
diff --git a/src/frontmatter.mjs b/src/frontmatter.mjs
--- a/src/frontmatter.mjs
+++ b/src/frontmatter.mjs
@@ -211,13 +211,14 @@
   if (collected.length === 0) {
     return chomp === "keep" ? "\n".repeat(trailingBlanks) : "";
   }
-  const indents = collected
-    .filter((entry) => entry.text.trim() !== "")
-    .map((entry) => {
-      const match = entry.text.match(/^\s*/);
-      return match ? match[0].length : 0;
-    });
-  const indent = indents.length > 0 ? Math.min(...indents) : 0;
+  let indent = Infinity;
+  for (const entry of collected) {
+    if (entry.text.trim() === "") continue;
+    const match = entry.text.match(/^\s*/);
+    const len = match ? match[0].length : 0;
+    if (len < indent) indent = len;
+  }
+  if (!Number.isFinite(indent)) indent = 0;
   const content = collected.map((entry) =>
     entry.text.slice(Math.min(indent, entry.text.length)).replace(/[ \t]+$/, ""),
   );
```

### Verification
Run `node --test`.
