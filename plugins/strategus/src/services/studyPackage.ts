import lock from '../../../../execution/hades/renv.lock?raw';
import { exportStudy } from '../../../../packages/study-package/src/index.ts';
import { registerStudy } from '../../../../packages/study-package/src/browser.ts';
import { useStudiesStore } from '../store/useStudiesStore';
import { useStrategusStore } from '../store/useStrategusStore';

export async function downloadPackage(spec: unknown) {
  const studies = useStudiesStore();
  const editor = useStrategusStore();
  const { manifest, blob } = await exportStudy(studies.currentRowId ?? studies.draftId, editor.studyName, spec, lock);
  registerStudy(manifest);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'study.zip';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return manifest.revision;
}
