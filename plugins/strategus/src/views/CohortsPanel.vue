<template>
  <div>
    <!-- Page header (standalone only) -->
    <template v-if="!props.embedded">
      <div class="text-overline text-medium-emphasis">
        Study Design
      </div>
      <div style="width: 28px; height: 2px; background: #eb6622; margin-bottom: 8px" />
    </template>
    <div
      v-if="!props.embedded"
      class="mb-3"
    >
      <h1 class="text-h4 font-weight-light text-primary mb-1">
        Cohorts
      </h1>
      <p class="text-body-2 text-medium-emphasis">
        Select cohorts and assign their roles
      </p>
    </div>

    <AtlasDataTable
      v-if="store.cohorts.length"
      class="bordered-table mb-2"
      caption="Study cohorts"
      :headers="cohortHeaders"
      :items="store.cohorts"
      item-value="cohortId"
      :items-per-page="-1"
      hide-default-footer
    >
      <template #item.role="{ item }">
        <AtlasSelect
          :model-value="item.role"
          :aria-label="`Role for ${item.cohortName}`"
          :items="roleOptions"
          hide-details
          @update:model-value="val => onRoleChange(item, val as CohortRole)"
        />
      </template>
      <template #item.subjectCount="{ item }">
        {{ item.subjectCount?.toLocaleString() ?? '—' }}
      </template>
      <template #item.actions="{ item }">
        <AtlasIconButton
          icon="mdi-delete-outline"
          ariaLabel="Remove cohort"
          tone="danger"
          size="sm"
          @click="removeCohort(item.cohortId)"
        />
      </template>
    </AtlasDataTable>
    <div
      v-else
      class="empty-state-compact"
    >
      No cohorts yet.
    </div>

    <div class="d-flex justify-end mb-2">
      <AtlasButton
        variant="tonal"
        tone="primary"
        size="sm"
        prepend-icon="mdi-plus"
        @click="showAddDialog = true"
      >
        Add Cohort
      </AtlasButton>
    </div>

    <!-- CohortPicker Dialog -->
    <CohortPicker
      v-model="showAddDialog"
      :message-bus="messageBus"
      @select="onCohortSelected"
    />

    <!-- Cohort Subsets Advanced Section -->
    <AdvancedSection>
      <div class="text-subtitle-2 mb-2">
        Cohort Subsets
      </div>
      <p class="text-caption text-medium-emphasis mb-3">
        Define named subset restrictions (e.g., first-time use) and apply them to cohorts. User-defined
        subsets use IDs ≥ 1000 to avoid collision with TCI-derived subsets.
      </p>

      <!-- Subset definition cards -->
      <div
        v-if="store.cohortSubsetDefinitions.length > 0"
        class="mb-3"
      >
        <div
          v-for="def in store.cohortSubsetDefinitions"
          :key="def.id"
          class="subset-card d-flex align-center pa-2 mb-2 rounded"
        >
          <div class="flex-grow-1">
            <div class="text-body-2 font-weight-medium">
              {{ def.name }}
            </div>
            <div class="text-caption text-medium-emphasis">
              {{ def.operators.length }} operator{{ def.operators.length !== 1 ? 's' : '' }}
              · ID {{ def.id }}
            </div>
          </div>
          <AtlasIconButton
            icon="mdi-pencil"
            ariaLabel="Edit subset"
            tone="neutral"
            size="sm"
            class="mr-1"
            @click="openEditSubsetDialog(def)"
          />
          <AtlasIconButton
            icon="mdi-delete"
            ariaLabel="Delete subset"
            tone="danger"
            size="sm"
            @click="deleteSubsetDef(def.id)"
          />
        </div>
      </div>
      <div
        v-else
        class="text-body-2 text-medium-emphasis mb-3"
      >
        No subset definitions yet.
      </div>

      <AtlasButton
        size="sm"
        variant="tonal"
        tone="primary"
        prepend-icon="mdi-plus"
        class="mb-3"
        @click="openAddSubsetDialog"
      >
        Add Subset Definition
      </AtlasButton>

      <!-- Assignment table: cohorts × subsets -->
      <template v-if="store.cohortSubsetDefinitions.length > 0 && store.cohorts.length > 0">
        <div class="text-caption text-medium-emphasis mb-1">
          Apply subsets to cohorts
        </div>
        <AtlasDataTable
          class="bordered-table mb-2"
          caption="Apply subsets to cohorts"
          :headers="subsetHeaders"
          :items="store.cohorts"
          item-value="cohortId"
          :items-per-page="-1"
          hide-default-footer
        >
          <template
            v-for="def in store.cohortSubsetDefinitions"
            :key="def.id"
            #[`item.subset${def.id}`]="{ item }"
          >
            <AtlasCheckbox
              :aria-label="`${def.name} for ${item.cohortName}`"
              :model-value="isSubsetAssigned(item.cohortId, def.id)"
              class="d-flex justify-center"
              hide-details
              @update:model-value="val => setSubsetAssignment(item.cohortId, def.id, !!val)"
            />
          </template>
        </AtlasDataTable>
      </template>
    </AdvancedSection>

    <!-- Add/Edit Subset Definition Dialog -->
    <AtlasDialog
      v-model="showSubsetDialog"
      eyebrow="COHORT"
      :title="(editingSubset ? 'Edit' : 'Add') + ' Subset Definition'"
      :max-width="600"
      @close="showSubsetDialog = false"
    >
      <AtlasTextField
        v-model="subsetForm.name"
        label="Name"
        class="mb-3"
      />

      <div class="text-caption text-medium-emphasis mb-2">
        Operators
      </div>

      <div
        v-for="(op, idx) in subsetForm.operators"
        :key="idx"
        class="operator-card pa-3 mb-2 rounded"
      >
        <div class="d-flex align-center mb-2">
          <AtlasSelect
            v-model="op.type"
            :items="operatorTypeItems"
            label="Type"
            class="flex-grow-1 mr-2"
          />
          <AtlasIconButton
            icon="mdi-delete"
            ariaLabel="Remove operator"
            tone="danger"
            size="sm"
            @click="removeOperator(idx)"
          />
        </div>

        <!-- LimitSubsetOperator fields -->
        <template v-if="op.type === 'LimitSubsetOperator'">
          <AtlasRow dense>
            <AtlasCol cols="6">
              <AtlasTextField
                v-model.number="op.priorTime"
                label="Prior time (days)"
                type="number"
              />
            </AtlasCol>
            <AtlasCol cols="6">
              <AtlasTextField
                v-model.number="op.followUpTime"
                label="Follow-up time (days)"
                type="number"
              />
            </AtlasCol>
          </AtlasRow>
          <AtlasSelect
            v-model="op.limitTo"
            :items="limitToItems"
            label="Limit to"
            class="mt-2"
          />
          <AtlasRow
            dense
            class="mt-2"
          >
            <AtlasCol cols="6">
              <AtlasTextField
                v-model="op.calendarStartDate"
                label="Calendar start date"
                placeholder="YYYY-MM-DD"
              />
            </AtlasCol>
            <AtlasCol cols="6">
              <AtlasTextField
                v-model="op.calendarEndDate"
                label="Calendar end date"
                placeholder="YYYY-MM-DD"
              />
            </AtlasCol>
          </AtlasRow>
        </template>

        <!-- DemographicSubsetOperator fields -->
        <template v-else-if="op.type === 'DemographicSubsetOperator'">
          <AtlasRow dense>
            <AtlasCol cols="6">
              <AtlasTextField
                v-model.number="op.ageMin"
                label="Min age"
                type="number"
              />
            </AtlasCol>
            <AtlasCol cols="6">
              <AtlasTextField
                v-model.number="op.ageMax"
                label="Max age"
                type="number"
              />
            </AtlasCol>
          </AtlasRow>
          <AtlasSelect
            v-model="op.gender"
            :items="genderItems"
            label="Gender"
            multiple
            class="mt-2"
          />
        </template>

        <!-- CohortSubsetOperator fields -->
        <template v-else-if="op.type === 'CohortSubsetOperator'">
          <AtlasSelect
            v-model="op.cohortIds"
            :items="cohortSelectItems"
            label="Cohorts"
            multiple
            class="mb-2"
          />
          <AtlasCheckbox
            v-model="op.negate"
            label="Negate (exclude these cohorts)"
          />
        </template>
      </div>

      <AtlasButton
        size="sm"
        variant="ghost"
        tone="primary"
        prepend-icon="mdi-plus"
        @click="addOperator"
      >
        Add Operator
      </AtlasButton>

      <template #actions>
        <AtlasButton
          variant="ghost"
          @click="showSubsetDialog = false"
        >
          Cancel
        </AtlasButton>
        <AtlasButton
          :disabled="!subsetForm.name.trim()"
          @click="saveSubsetDef"
        >
          Save
        </AtlasButton>
      </template>
    </AtlasDialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, inject } from 'vue';
import { AtlasDataTable, AtlasDialog, AtlasButton, AtlasIconButton, AtlasSelect, AtlasCheckbox, AtlasTextField, AtlasRow, AtlasCol } from '@ohdsi/atlas-ui';
import { useStrategusStore } from '../store/useStrategusStore';
import type { CohortEntry, CohortRole, CohortSubsetDefinition, CohortSubsetOperator } from '../store/useStrategusStore';
import CohortPicker from '../components/CohortPicker.vue';
import AdvancedSection from '../components/AdvancedSection.vue';

const cohortHeaders = [
  { title: 'ID', key: 'cohortId', sortable: false },
  { title: 'Name', key: 'cohortName', sortable: false },
  { title: 'Role', key: 'role', minWidth: 160, sortable: false },
  { title: 'Subjects', key: 'subjectCount', sortable: false },
  { title: '', key: 'actions', width: 48, sortable: false },
];

const props = defineProps<{ embedded?: boolean }>();
const store = useStrategusStore();

const subsetHeaders = computed(() => [
  { title: 'Cohort', key: 'cohortName', sortable: false },
  ...store.cohortSubsetDefinitions.map(def => ({
    title: def.name, key: `subset${def.id}`, sortable: false, align: 'center' as const, minWidth: 80,
  })),
]);

const messageBus = inject('messageBus') as
  | { request: <TReq, TRes>(t: string, p: TReq) => Promise<TRes> }
  | undefined;

const roleOptions: CohortRole[] = ['Target', 'Comparator', 'Outcome', 'Indication'];

const showAddDialog = ref(false);

// ── Subset dialog state ───────────────────────────────────────────────────────

const showSubsetDialog = ref(false);
const editingSubset = ref<CohortSubsetDefinition | null>(null);

interface OperatorForm extends CohortSubsetOperator {
  // all fields from CohortSubsetOperator, already covers everything
}

interface SubsetForm {
  name: string;
  operators: OperatorForm[];
}

const subsetForm = ref<SubsetForm>({ name: '', operators: [] });

const operatorTypeItems = [
  { title: 'Limit (first use, time window)', value: 'LimitSubsetOperator' },
  { title: 'Demographic (age, gender)', value: 'DemographicSubsetOperator' },
  { title: 'Cohort membership', value: 'CohortSubsetOperator' },
];

const limitToItems = [
  { title: 'First ever', value: 'firstEver' },
  { title: 'All', value: 'all' },
  { title: 'Last ever', value: 'lastEver' },
  { title: 'Earliest remaining', value: 'earliestRemaining' },
  { title: 'Latest remaining', value: 'latestRemaining' },
];

const genderItems = [
  { title: 'Male (8507)', value: 8507 },
  { title: 'Female (8532)', value: 8532 },
];

const cohortSelectItems = computed(() =>
  store.cohorts.map((c) => ({ title: `${c.cohortName} (${c.cohortId})`, value: c.cohortId }))
);

function nextSubsetId(): number {
  if (store.cohortSubsetDefinitions.length === 0) return 1000;
  return Math.max(...store.cohortSubsetDefinitions.map((d) => d.id)) + 1;
}

function openAddSubsetDialog() {
  editingSubset.value = null;
  subsetForm.value = { name: '', operators: [] };
  showSubsetDialog.value = true;
}

function openEditSubsetDialog(def: CohortSubsetDefinition) {
  editingSubset.value = def;
  subsetForm.value = {
    name: def.name,
    operators: def.operators.map((op) => ({ ...op })),
  };
  showSubsetDialog.value = true;
}

function addOperator() {
  subsetForm.value.operators.push({ type: 'LimitSubsetOperator', limitTo: 'firstEver', priorTime: 365, followUpTime: 1 });
}

function removeOperator(idx: number) {
  subsetForm.value.operators.splice(idx, 1);
}

function saveSubsetDef() {
  if (!subsetForm.value.name.trim()) return;

  if (editingSubset.value) {
    const idx = store.cohortSubsetDefinitions.findIndex((d) => d.id === editingSubset.value!.id);
    if (idx !== -1) {
      store.cohortSubsetDefinitions[idx] = {
        id: editingSubset.value.id,
        name: subsetForm.value.name,
        operators: subsetForm.value.operators.map((op) => ({ ...op })),
      };
    }
  } else {
    store.cohortSubsetDefinitions.push({
      id: nextSubsetId(),
      name: subsetForm.value.name,
      operators: subsetForm.value.operators.map((op) => ({ ...op })),
    });
  }

  showSubsetDialog.value = false;
}

function deleteSubsetDef(id: number) {
  const idx = store.cohortSubsetDefinitions.findIndex((d) => d.id === id);
  if (idx !== -1) store.cohortSubsetDefinitions.splice(idx, 1);
  // Remove assignments for this subset
  for (const assignment of store.cohortSubsetAssignments) {
    const sIdx = assignment.subsetIds.indexOf(id);
    if (sIdx !== -1) assignment.subsetIds.splice(sIdx, 1);
  }
  // Remove empty assignments
  const toRemove = store.cohortSubsetAssignments
    .filter((a) => a.subsetIds.length === 0)
    .map((a) => a.cohortId);
  for (const cohortId of toRemove) {
    const aIdx = store.cohortSubsetAssignments.findIndex((a) => a.cohortId === cohortId);
    if (aIdx !== -1) store.cohortSubsetAssignments.splice(aIdx, 1);
  }
}

// ── Assignment helpers ────────────────────────────────────────────────────────

function isSubsetAssigned(cohortId: number, subsetId: number): boolean {
  const assignment = store.cohortSubsetAssignments.find((a) => a.cohortId === cohortId);
  return assignment ? assignment.subsetIds.includes(subsetId) : false;
}

function setSubsetAssignment(cohortId: number, subsetId: number, assign: boolean) {
  let assignment = store.cohortSubsetAssignments.find((a) => a.cohortId === cohortId);
  if (assign) {
    if (!assignment) {
      store.cohortSubsetAssignments.push({ cohortId, subsetIds: [subsetId] });
    } else if (!assignment.subsetIds.includes(subsetId)) {
      assignment.subsetIds.push(subsetId);
    }
  } else {
    if (assignment) {
      const idx = assignment.subsetIds.indexOf(subsetId);
      if (idx !== -1) assignment.subsetIds.splice(idx, 1);
      if (assignment.subsetIds.length === 0) {
        const aIdx = store.cohortSubsetAssignments.indexOf(assignment);
        store.cohortSubsetAssignments.splice(aIdx, 1);
      }
    }
  }
}

// ── Cohort management ─────────────────────────────────────────────────────────

function syncOutcomeEntry(cohortId: number, cohortName: string, add: boolean) {
  const idx = store.outcomes.findIndex(o => o.cohortId === cohortId);
  if (add && idx === -1) {
    store.outcomes.push({ cohortId, cleanWindow: 365 });
  } else if (!add && idx !== -1) {
    store.outcomes.splice(idx, 1);
  }
}

function onCohortSelected(cohort: { cohortId: number; cohortName: string; subjectCount: number | null; cohortDefinition: string }) {
  const entry: CohortEntry = {
    cohortId: cohort.cohortId,
    cohortName: cohort.cohortName,
    role: 'Target',
    subjectCount: cohort.subjectCount,
    cohortDefinition: cohort.cohortDefinition,
  };

  store.cohorts.push(entry);

  if (entry.role === 'Outcome') {
    syncOutcomeEntry(entry.cohortId, entry.cohortName, true);
  }
}

function onRoleChange(cohort: CohortEntry, newRole: CohortRole) {
  const wasOutcome = cohort.role === 'Outcome';
  const isOutcome = newRole === 'Outcome';
  cohort.role = newRole;

  if (!wasOutcome && isOutcome) {
    syncOutcomeEntry(cohort.cohortId, cohort.cohortName, true);
  } else if (wasOutcome && !isOutcome) {
    syncOutcomeEntry(cohort.cohortId, cohort.cohortName, false);
  }
}

function removeCohort(cohortId: number) {
  const idx = store.cohorts.findIndex(c => c.cohortId === cohortId);
  if (idx !== -1) store.cohorts.splice(idx, 1);
  // Also remove from outcomes
  syncOutcomeEntry(cohortId, '', false);
  // Remove subset assignments for this cohort
  const aIdx = store.cohortSubsetAssignments.findIndex((a) => a.cohortId === cohortId);
  if (aIdx !== -1) store.cohortSubsetAssignments.splice(aIdx, 1);
}
</script>

<style scoped>
.subset-card {
  background: rgb(var(--v-theme-surface-variant));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.operator-card {
  background: rgba(var(--v-theme-surface-variant), 0.5);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
</style>
