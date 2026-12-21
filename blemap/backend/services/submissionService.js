import {
    findNearestCase,
    attachToExistingCase,
    createNewCase
} from "./caseService.js";

import {
  getSubmissionById,
  confirmSubmission
} from "../repositories/submissionRepository.js";

// I need to find a way to make this threshold configurable, but for now, let's just hardcode it.
const SIMILARITY_THRESHOLD = 0.75;

export async function processSubmission(submissionId) {
  // 1. Load the submission.
  const submission = await getSubmissionById(submissionId);

  if (!submission) {
    const error = new Error("Submission not found");
    error.status = 404;
    throw error;
  }

  // 2. Ensure the submission is eligible for confirmation.
  if (
    submission.processing_status !== "embedded" ||
    !submission.embedding
  ) {
    const error = new Error(
      "This submission needs embedding first"
    );
    error.status = 400;
    throw error;
  }

  if (submission.review_status !== "pending") {
    const error = new Error("Submission already reviewed");
    error.status = 409;
    throw error;
  }

  // 3. Match using the stored embedding.
  const nearestCase = await findNearestCase(
    submission.embedding
  );

  let resultingCase;

  // 4. Attach to an existing Case or create a new one.
  if (nearestCase.case) {
    resultingCase = await attachToExistingCase(
      nearestCase.case.id,
      submission.raw_text
    );
  } else {
    resultingCase = await createNewCase(
      submission.raw_text,
      submission.embedding
    );
  }

  // 5. Confirm and associate the resulting Case.
  return await confirmSubmission(
    submission.id,
    resultingCase.id
  );
}