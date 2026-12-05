import type { FastifyInstance } from 'fastify';
import type { SightlineRepository } from '../db/repository.ts';
import { buildFairEvaluationPrompt } from '../engines/adapters/base.ts';

export function registerTaskRoutes(app: FastifyInstance, repo: SightlineRepository): void {
  // GET /api/tasks/:id — Full task, scene graph, image, ground truth, paired counterfactual & model responses
  app.get<{ Params: { id: string } }>('/api/tasks/:id', async (req, reply) => {
    const task = repo.getTask(req.params.id);
    if (!task) return reply.code(404).send({ error: 'Task not found' });

    const scene = repo.getScene(task.sceneId);
    if (!scene) return reply.code(404).send({ error: 'Scene not found' });

    const run = repo.getRun(task.runId);
    const responses = repo.getResponsesForTask(task.taskId);
    const modelMap = new Map(run?.manifest.models.map((m) => [m.modelId, m]) ?? []);

    // Find counterfactual paired sibling if present
    let pairedSibling: {
      task: typeof task;
      scene: typeof scene;
      responses: typeof responses;
    } | null = null;

    if (task.pairId) {
      const pairTasks = repo.getTasksByPairId(task.pairId);
      const siblingTask = pairTasks.find((t) => t.taskId !== task.taskId);
      if (siblingTask) {
        const siblingScene = repo.getScene(siblingTask.sceneId);
        if (siblingScene) {
          pairedSibling = {
            task: siblingTask,
            scene: siblingScene,
            responses: repo.getResponsesForTask(siblingTask.taskId),
          };
        }
      }
    }

    const promptPreview = buildFairEvaluationPrompt(task.questionText, task.answerType, false);

    return {
      task,
      scene,
      promptSentToModels: promptPreview,
      responses: responses.map((r) => ({
        ...r,
        model: modelMap.get(r.modelId) ?? null,
      })),
      pairedSibling,
    };
  });
}
