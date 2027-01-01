/** JSON Schemas for structured AI replies. */

export const DOCUMENT_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Concise factual summary of the document.' },
    education: { type: 'array', items: { type: 'string' } },
    experience: { type: 'array', items: { type: 'string' } },
    projects: { type: 'array', items: { type: 'string' } },
    certifications: { type: 'array', items: { type: 'string' } },
    extractedSkills: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          category: { type: 'string' },
          evidence: { type: 'string' },
        },
        required: ['name', 'category', 'evidence'],
      },
    },
    missingInformation: { type: 'array', items: { type: 'string' } },
    suggestions: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'summary',
    'education',
    'experience',
    'projects',
    'certifications',
    'extractedSkills',
    'missingInformation',
    'suggestions',
  ],
};

export const SKILL_GAP_SCHEMA = {
  type: 'object',
  properties: {
    overview: { type: 'string' },
    skills: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          category: { type: 'string' },
          status: {
            type: 'string',
            enum: ['demonstrated', 'developing', 'self_reported', 'not_assessed', 'missing'],
          },
          priority: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
          evidence: { type: 'string' },
          scoringRationale: { type: 'string' },
          recommendedAction: { type: 'string' },
        },
        required: ['name', 'category', 'status', 'priority', 'evidence', 'scoringRationale', 'recommendedAction'],
      },
    },
  },
  required: ['overview', 'skills'],
};

export const ROADMAP_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    estimatedWeeks: { type: 'number' },
    phases: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          phaseTitle: { type: 'string' },
          description: { type: 'string' },
          durationWeeks: { type: 'number' },
          prerequisites: { type: 'array', items: { type: 'string' } },
          topics: { type: 'array', items: { type: 'string' } },
          exercises: { type: 'array', items: { type: 'string' } },
          miniProject: { type: 'string' },
          majorProject: { type: 'string' },
          assessment: { type: 'string' },
          objectives: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                description: { type: 'string' },
                estimatedMinutes: { type: 'number' },
              },
              required: ['title', 'description', 'estimatedMinutes'],
            },
          },
        },
        required: [
          'phaseTitle',
          'description',
          'durationWeeks',
          'prerequisites',
          'topics',
          'exercises',
          'miniProject',
          'majorProject',
          'assessment',
          'objectives',
        ],
      },
    },
  },
  required: ['title', 'summary', 'estimatedWeeks', 'phases'],
};

export const PRACTICE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          question: { type: 'string' },
          type: { type: 'string', enum: ['mcq', 'open'] },
          options: { type: 'array', items: { type: 'string' } },
          correctIndex: { type: 'number' },
          hint: { type: 'string' },
          explanation: { type: 'string' },
          skillTag: { type: 'string' },
        },
        required: ['id', 'question', 'type', 'hint', 'explanation', 'skillTag'],
      },
    },
  },
  required: ['title', 'questions'],
};

export const EVALUATION_SCHEMA = {
  type: 'object',
  properties: {
    isCorrect: { type: 'boolean' },
    score: { type: 'number' },
    feedback: { type: 'string' },
    strengths: { type: 'array', items: { type: 'string' } },
    improvements: { type: 'array', items: { type: 'string' } },
    nextStep: { type: 'string' },
  },
  required: ['isCorrect', 'score', 'feedback', 'strengths', 'improvements', 'nextStep'],
};

export const PROJECTS_SCHEMA = {
  type: 'object',
  properties: {
    projects: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          difficulty: { type: 'string', enum: ['beginner', 'intermediate', 'advanced'] },
          requiredSkills: { type: 'array', items: { type: 'string' } },
          learningObjectives: { type: 'array', items: { type: 'string' } },
          milestones: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'description', 'difficulty', 'requiredSkills', 'learningObjectives', 'milestones'],
      },
    },
  },
  required: ['projects'],
};
