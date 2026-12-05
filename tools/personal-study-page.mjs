// Integrated by the static course builder at /tools/study-experiment/.
// The shared page chrome supplies normal site styles, navigation, CSP and theme.
export const personalStudyAssets = ['personal-study.mjs','personal-study.css','personal-data.mjs'];
export function personalStudyBody(base='../../'){
  return `<link rel="stylesheet" href="${base}assets/personal-study.css">
<script type="module" src="${base}assets/personal-study.mjs"></script>
<article class="personal-study" id="personal-study">
  <div class="reading">
    <p class="eyebrow">Project A · Local decision journal</p>
    <h1>My study experiment</h1>
    <nav aria-label="Study experiment links"><a href="${base}lessons/my-study-experiment/">Return to the lesson</a> · <a href="${base}projects/adaptive-study/">Adaptive study project</a></nav>
    <p>Compare activities you choose for your own study. This is a record and optional suggestion tool, not a measurement of your ability or a guarantee of learning. It does not schedule, monitor or reward time spent studying.</p>
    <aside class="privacy-note" aria-labelledby="privacy-heading">
      <h2 id="privacy-heading">Your choice, your device</h2>
      <p>Use fictional practice records to try the controls without entering personal information. Actual records are voluntary. There is no account, upload, analytics or hidden sync. Records are stored in this browser profile when available. This tool does not encrypt or access-control local records; someone using the same profile, or scripts on other pages hosted on this same origin, may be able to read them. You can export or delete them. Do not include sensitive information or records about someone else. Lesson notes and drafts have separate storage; clearing this tool does not erase them.</p>
    </aside>
    <p id="personal-storage" class="status" role="status">Loading local study tool…</p>
    <noscript><p>The records tool requires JavaScript. The course text remains available without it.</p></noscript>
  </div>
  <div id="personal-controls" hidden>
    <section class="personal-section" aria-labelledby="experiment-heading">
      <h2 id="experiment-heading">Choose or create an experiment</h2>
      <div id="personal-existing" hidden>
        <label for="personal-project-select">Experiment</label><select id="personal-project-select"></select>
      </div>
      <details id="personal-create-panel" open><summary>Create a study experiment</summary>
        <form id="personal-create">
          <div class="field-grid">
            <div><label for="personal-title">Experiment name (optional)</label><input id="personal-title" maxlength="100" placeholder="e.g. Learning a new topic" autocomplete="off"></div>
            <div><label for="personal-subject">Subject (optional)</label><input id="personal-subject" maxlength="120" autocomplete="off"></div>
          </div>
          <label for="personal-origin">Record origin</label><select id="personal-origin">
            <option value="practice">Fictional practice</option><option value="actual">Actual voluntary records</option>
          </select>
          <label id="personal-actual-consent-field" class="checkbox-line" hidden><input type="checkbox" id="personal-actual-consent" disabled>I choose to enter actual observations and understand how local browser records are visible.</label>
          <p class="hint">Practice and actual records always belong to separate experiments. Practice values are entered by you and are not evidence of real outcomes.</p>
          <button class="primary" type="submit">Create study experiment</button>
        </form>
      </details>
      <p class="personal-message" id="personal-global-status" role="status"></p>
    </section>
    <div id="personal-active" hidden>
      <div class="project-banner">
        <h2 id="personal-project-name">Current experiment</h2>
        <p id="personal-project-origin"></p><p id="personal-project-subject" class="hint"></p>
      </div>
      <section class="personal-section" aria-labelledby="approved-heading">
        <h2 id="approved-heading">Approved activities</h2>
        <p>List the activities you are willing to try. For example, a short recall quiz or explaining an example. Retiring an activity removes it from suggestions but preserves past observations.</p>
        <form id="personal-add-activity" class="personal-inline-form">
          <div><label for="personal-activity-name">Activity name</label><input id="personal-activity-name" maxlength="80" required autocomplete="off"></div><button type="submit">Add activity</button>
        </form>
        <ul class="activity-list" id="personal-activities"></ul>
        <p class="personal-message" id="personal-activity-status" role="status"></p>
      </section>
      <section class="personal-section" aria-labelledby="settings-heading">
        <h2 id="settings-heading">Decision settings</h2>
        <form id="personal-settings">
          <div class="field-grid">
            <div><label for="personal-mode">Decision mode</label><select id="personal-mode">
              <option value="manual">Manual</option><option value="fixed">Fixed schedule</option><option value="random">Random assignment</option><option value="contextual">Contextual suggestion</option>
            </select></div>
            <div><label for="personal-outcome">Outcome to compare</label><select id="personal-outcome">
              <option value="usefulness">Usefulness (1–5)</option><option value="recall">Delayed recall (0–4)</option>
            </select></div>
            <div id="personal-fixed-field" hidden><label for="personal-fixed">Fixed activity</label><select id="personal-fixed"></select></div>
            <div id="personal-epsilon-field" hidden><label for="personal-epsilon">Exploration probability</label><input id="personal-epsilon" type="number" inputmode="decimal" min="0" max="0.2" step="any" value="0.1"><p class="hint">0 to 0.2; chance of a random suggestion when some scored evidence exists.</p></div>
          </div>
          <p class="hint" id="personal-mode-help"></p>
          <p>Use one consistent measure. Usefulness is your own 1–5 rating (1 not useful, 5 very useful). Delayed recall is the number correct out of four self-check items on a consistent rubric. Missing feedback is excluded, not scored as zero.</p>
          <button type="submit">Save decision settings</button>
          <p class="personal-message" id="personal-settings-status" role="status"></p>
        </form>
      </section>
      <section class="personal-section" aria-labelledby="decision-heading">
        <h2 id="decision-heading">Make a voluntary decision</h2>
        <p class="hint" id="personal-saved-settings"></p>
        <form id="personal-record">
          <fieldset><legend>Context before choosing</legend>
            <div class="field-grid">
              <div><label for="personal-topic">Topic (optional)</label><input id="personal-topic" maxlength="120" autocomplete="off"></div>
              <div><label for="personal-familiarity">Familiarity</label><select id="personal-familiarity"><option value="new">New</option><option value="practised">Practised</option></select></div>
              <div><label for="personal-minutes">Available minutes (optional)</label><input id="personal-minutes" type="number" inputmode="numeric" min="1" max="480" step="1"></div>
            </div>
            <p class="hint">Only Familiarity chooses an estimate group in this simple method. Topic and available time are optional notes, not recommendation inputs.</p>
          </fieldset>
          <div class="actions"><button id="personal-suggest" type="button">Suggest activity</button><button id="personal-skip" type="button">Skip decision</button></div>
          <p class="suggestion-box" id="personal-suggestion" role="status">No suggestion requested. You can always choose manually or stop.</p>
          <div class="field-grid">
            <div><label for="personal-chosen">Choose activity</label><select id="personal-chosen" required></select></div>
            <div><label for="personal-performed">Activity date</label><input id="personal-performed" type="date" required></div>
            <div><label for="personal-usefulness">Usefulness (optional)</label><select id="personal-usefulness"><option value="">Not recorded</option><option value="1">1 — not useful</option><option value="2">2</option><option value="3">3</option><option value="4">4</option><option value="5">5 — very useful</option></select></div>
          </div>
          <label class="checkbox-line"><input type="checkbox" id="personal-request-recall">Request delayed recall feedback</label>
          <p class="hint">Choose what you actually did, even if it differs from a suggestion. Save only a completed activity. A skipped suggestion or missing score is not a failure.</p>
          <button class="primary" type="submit" id="personal-record-button">Record completed activity</button>
          <p class="personal-message" id="personal-record-status" role="status"></p>
        </form>
      </section>
      <section class="personal-section" aria-labelledby="evidence-heading">
        <h2 id="evidence-heading">Evidence by context</h2>
        <p class="hint">These personal summaries and suggestions are local JavaScript calculations over your entered records, not a WebAssembly simulation or unseen outcome predictions.</p>
        <p id="personal-mean-description"></p>
        <div class="metrics personal-metrics" role="group" aria-label="Recorded activity totals">
          <div><span>Completed activities</span><strong id="personal-completed-count">0</strong></div>
          <div><span>Scored outcomes</span><strong id="personal-scored-count">0</strong></div>
          <div><span>Pending recall</span><strong id="personal-pending-count">0</strong></div>
        </div>
        <p class="hint">Pending and skipped recall counts are shown separately from scored outcomes on the selected scale. Descriptive evidence only. A single score gives no evidence of variation, and a small sample need not represent future outcomes. Choices are self-selected or may be overridden; these counts do not establish which activity caused better learning.</p>
        <p class="hint">Scroll the table sideways if columns are out of view.</p>
        <div class="table-wrap" tabindex="0" role="region" aria-label="Observed outcomes by familiarity"><table id="personal-estimates"><caption>Recorded scores by familiarity and activity</caption><thead><tr><th scope="col">Familiarity</th><th scope="col">Activity</th><th scope="col">Performed</th><th scope="col">Scored (n)</th><th scope="col">Mean</th><th scope="col">Observed min–max</th><th scope="col">Unscored</th><th scope="col">Pending recall</th><th scope="col">Skipped recall</th></tr></thead><tbody></tbody></table></div>
      </section>
      <section class="personal-section" aria-labelledby="pending-heading">
        <h2 id="pending-heading">Pending recall feedback</h2>
        <p>Return later to record an optional self-check score. A zero is a valid score; leaving feedback pending or skipping it adds no score.</p>
        <div id="personal-pending-list"></div>
        <button id="personal-pending-more" type="button" hidden>Show more pending feedback</button>
        <p class="personal-message" id="personal-pending-status" role="status"></p>
      </section>
      <section class="personal-section" aria-labelledby="timeline-heading">
        <h2 id="timeline-heading">Evidence timeline</h2>
        <p>Actual performed choices receive credit, not suggested alternatives. A random suggestion that you override is not random assignment of the performed activity.</p>
        <p id="personal-timeline-count" class="hint"></p><div id="personal-timeline"></div>
        <button id="personal-timeline-more" type="button" hidden>Show more observations</button>
        <p class="personal-message" id="personal-timeline-status" role="status"></p>
      </section>
    </div>
    <section class="personal-section" aria-labelledby="data-heading">
      <h2 id="data-heading">Save and manage records</h2>
      <p>Downloads contain the information you entered. Keep them somewhere you intend to share or keep private. JSON is the complete reimport format; CSV is for descriptive analysis in a spreadsheet. No export is sent to another service by this tool.</p>
      <div class="actions"><button id="personal-export-json" type="button">Export JSON</button><button id="personal-export-csv" type="button">Export CSV</button></div>
      <label for="personal-import-file">Import JSON</label><input type="file" id="personal-import-file" accept=".json,application/json">
      <p id="personal-import-preview" role="status" class="personal-message">Choose a JSON export to preview it.</p>
      <button id="personal-import-confirm" type="button" disabled>Import as new experiment</button>
      <details><summary>Delete records from this browser</summary>
        <p>These actions remove records from this tool only. Your lesson drafts and downloads are not deleted. Export first if you want a backup. Close any other tabs using this tool after deletion; an open tab may retain an older in-memory copy.</p>
        <div id="personal-delete-current">
          <label class="checkbox-line"><input type="checkbox" id="personal-delete-check">I understand this removes the selected experiment and its observations.</label>
          <button id="personal-delete-button" type="button" disabled>Delete experiment</button>
        </div>
        <label class="checkbox-line"><input type="checkbox" id="personal-clear-check">I understand this removes all actual and practice experiments in this browser.</label>
        <button id="personal-clear-button" type="button" disabled>Clear all personal records</button>
      </details>
      <p class="personal-message" id="personal-data-status" role="status"></p>
    </section>
  </div>
</article>`;
}
