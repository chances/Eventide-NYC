// Builds the POST/PUT body for saving an annotation from the workbench state.
// Pure: no fetch. Keys that the save should not change are left out entirely,
// so a PUT keeps the stored value.

import { centroid } from "./pose-math.ts";
import { changesForSave, type Ghost, relatedForSave } from "./ghosts.ts";
import type {
  AnnotationChange,
  AnnotationRelated,
  IplInstance,
  Vec3,
} from "./types.ts";

export interface SaveInput {
  form: { title: string; note: string; category: string };
  sourceId: string;
  /** Selected instances, resolved against the unfiltered world list. */
  selected: IplInstance[];
  /** The instance the object fields describe, or null when nothing is selected. */
  primary: IplInstance | null;
  ghosts: Ghost[];
  missing: AnnotationChange[];
  missingRelated: AnnotationRelated[];
  camera: { pos: Vec3; target: Vec3 };
  /** True when overwriting an existing annotation (PUT). */
  editing: boolean;
  /** Where a new annotation is placed when nothing is selected or ghosted. */
  cameraTarget: Vec3;
}

export interface AnnotationSaveBody {
  title: string;
  note: string;
  category: string;
  sourceId: string;
  instanceKey?: string;
  objectId?: number;
  objectName?: string;
  sourceFile?: string;
  coords?: Vec3;
  camera: { pos: Vec3; target: Vec3 };
  changes: AnnotationChange[];
  related: AnnotationRelated[];
}

export function buildSaveBody(input: SaveInput): AnnotationSaveBody {
  const p = input.primary;
  const body: AnnotationSaveBody = {
    title: input.form.title.trim() ||
      (p ? `${p.name} issue` : "Map bookmark"),
    note: input.form.note.trim(),
    category: input.form.category,
    sourceId: input.sourceId,
    camera: input.camera,
    changes: changesForSave(input.ghosts, input.missing),
    related: [
      ...relatedForSave(input.selected, input.ghosts),
      ...input.missingRelated,
    ],
  };
  if (p) {
    body.instanceKey = p.key;
    body.objectId = p.id;
    body.objectName = p.name;
    body.sourceFile = p.sourceFile;
  }
  if (input.ghosts.length > 0) {
    body.coords = centroid(input.ghosts.map((g) => g.current));
  } else if (p) {
    body.coords = [...p.pos] as Vec3;
  } else if (!input.editing) {
    body.coords = [...input.cameraTarget] as Vec3;
  }
  return body;
}
