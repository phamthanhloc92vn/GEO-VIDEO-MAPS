import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ServerContext } from './context.js';
import {
  briefJsonSchema,
  buildAuthoringGuide,
  draftJsonSchema,
  loadExamples,
  videoSpecJsonSchema,
} from './guide.js';

const json = (uri: string, data: unknown) => ({
  contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
});

export function registerResources(server: McpServer, ctx: ServerContext): void {
  void ctx;
  server.registerResource(
    'video-spec-schema',
    'geovideo://schema/video-spec',
    {
      title: 'VideoSpec JSON schema',
      description:
        'JSON Schema of the VideoSpec the renderer reads (cross-field rules are checked by validate_spec).',
      mimeType: 'application/json',
    },
    (uri) => json(uri.href, videoSpecJsonSchema),
  );
  server.registerResource(
    'project-brief-schema',
    'geovideo://schema/project-brief',
    {
      title: 'ProjectBrief JSON schema',
      description: 'Shape of the brief for build_spec_from_brief.',
      mimeType: 'application/json',
    },
    (uri) => json(uri.href, briefJsonSchema),
  );
  server.registerResource(
    'script-draft-schema',
    'geovideo://schema/script-draft',
    {
      title: 'ScriptDraft JSON schema',
      description:
        'Strict shape of the script draft (build_spec_from_brief also accepts omitted null fields).',
      mimeType: 'application/json',
    },
    (uri) => json(uri.href, draftJsonSchema),
  );
  server.registerResource(
    'example-spec',
    'geovideo://example/spec',
    {
      title: 'Example VideoSpec',
      description: 'A complete valid VideoSpec (fictional project Sakura Riverside).',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, (await loadExamples()).spec),
  );
  server.registerResource(
    'authoring-guide',
    'geovideo://guide',
    {
      title: 'Authoring guide',
      description: 'The same text as the get_authoring_guide tool.',
      mimeType: 'text/markdown',
    },
    (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: buildAuthoringGuide() }],
    }),
  );

  server.registerPrompt(
    'make_real_estate_video',
    {
      title: 'Làm video bất động sản',
      description:
        'Step-by-step workflow to turn a project (name, address, description) into a rendered marketing video.',
      argsSchema: {
        name: z.string().describe('Project name, e.g. "Sakura Riverside".'),
        address: z.string().describe('Project address (street, ward, district, city).'),
        description: z
          .string()
          .optional()
          .describe(
            'What the user told you about the project (concept, selling points, price, hotline, amenities...).',
          ),
      },
    },
    ({ name, address, description }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Hãy làm một video marketing bất động sản cho dự án "${name}", địa chỉ: ${address}.`,
              description
                ? `Thông tin người dùng cung cấp: ${description}`
                : 'Người dùng chưa mô tả thêm: hãy hỏi lại những thông tin còn thiếu (giá, hotline, tiện ích nội khu, ảnh, mặt bằng, tiến độ) trước khi viết, và KHÔNG tự bịa số liệu hay pháp lý.',
              '',
              'Quy trình (dùng các tool của server geovideo):',
              '1. Gọi get_authoring_guide để đọc quy tắc, rồi get_example để xem dạng brief / draft.',
              '2. Viết brief từ thông tin thật của người dùng. Nếu cần, dùng geocode để xác nhận địa chỉ (có thể điền brief.location).',
              '3. Viết draft kịch bản: scene nào, thời lượng, lời đọc tiếng Việt (<= 2,5 từ/giây), 3-5 địa điểm lân cận có thật.',
              '4. Gọi build_spec_from_brief { brief, draft }. Đọc `notes`: địa điểm bị bỏ thì sửa searchQuery (dùng geocode) rồi dựng lại.',
              '5. Gọi preview_frame cho vài scene (ví dụ globe, location, connectivity, amenities, cta; sceneId + fraction 0.5) và NHÌN ảnh: chữ có tiếng Việt đúng, không bị cắt, ảnh không thiếu.',
              '6. Sửa bằng update_spec (JSON patch) rồi preview lại; dùng validate_spec để kiểm tra thời lượng.',
              '7. render_video { projectId, quality: "preview720" } để xem thử; hài lòng thì render_video với quality "full".',
              '8. Gọi get_render_status mỗi 15-20 giây tới khi state là "done", rồi báo cho người dùng đường dẫn file mp4 và srt.',
              '',
              'Lưu ý: ảnh/logo/mặt bằng của người dùng cần nằm trong workspace (projects/<id>/assets/) hoặc là URL https://. Chỉ dùng giọng FPT.AI khi người dùng yêu cầu (văn bản lời đọc sẽ gửi tới FPT.AI).',
            ].join('\n'),
          },
        },
      ],
    }),
  );
}
