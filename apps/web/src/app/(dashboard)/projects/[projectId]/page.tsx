import { redirect } from 'next/navigation';
import { requireProject } from '../../../../lib/server';

/** A project's front door: research leads start at its forms, field workers at their submissions. */
export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { project } = await requireProject(projectId);
  redirect(`/projects/${project.id}/${project.role === 'OWNER' ? 'forms' : 'submissions'}`);
}
