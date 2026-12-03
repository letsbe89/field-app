// 현장 입력 서버 (Supabase Edge Function 이름: records)
// - 입장 코드(비밀 값 ENTRY_CODE)가 맞아야 동작한다. 코드는 GitHub에 넣지 않는다.
// - 입력 내용은 테이블 inspections, 사진·도면은 비공개 저장소 버킷 eims-photos에 둔다.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const BUCKET = 'eims-photos';
const KEY_RE = /^[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}\.jpg$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_IMAGE = 5 * 1024 * 1024;

const json = (obj: unknown) =>
  new Response(JSON.stringify(obj), {
    status: 200,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });

const fail = (error: string) => json({ ok: false, error });
const AUTH_FAIL = () => json({ ok: false, auth: true, error: '입장 코드가 맞지 않습니다' });

const admin = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

function authed(code: string): boolean {
  const expected = Deno.env.get('ENTRY_CODE') ?? '';
  return expected !== '' && code === expected;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  try {
    if (req.method === 'GET') {
      if (!authed(url.searchParams.get('code') ?? '')) return AUTH_FAIL();
      const action = url.searchParams.get('action');
      if (action === 'check') return json({ ok: true });
      if (action === 'list') {
        const { data, error } = await admin().from('inspections').select('eq_id, id, data, updated_at');
        if (error) throw error;
        return json({
          ok: true,
          items: (data ?? []).map((r) => ({ eqId: r.eq_id, id: r.id, data: r.data, updatedAt: r.updated_at })),
        });
      }
      if (action === 'image') {
        const key = url.searchParams.get('key') ?? '';
        if (!KEY_RE.test(key)) return fail('잘못된 사진 주소입니다');
        const { data, error } = await admin().storage.from(BUCKET).download(key);
        if (error || !data) return fail('사진을 가져오지 못했습니다');
        return new Response(data, {
          status: 200,
          headers: { ...CORS, 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' },
        });
      }
      return fail('알 수 없는 요청입니다');
    }

    if (req.method === 'POST') {
      const body = await req.json();
      if (!authed(String(body.code ?? ''))) return AUTH_FAIL();

      if (body.action === 'save') {
        const it = body.item ?? {};
        if (typeof it.eqId !== 'string' || !it.eqId || it.eqId.length > 120) return fail('설비 번호가 잘못되었습니다');
        if (typeof it.id !== 'string' || !ID_RE.test(it.id)) return fail('입력 번호가 잘못되었습니다');
        const { data, error } = await admin()
          .from('inspections')
          .upsert({ eq_id: it.eqId, id: it.id, data: it, updated_at: new Date().toISOString() }, { onConflict: 'eq_id' })
          .select('updated_at')
          .single();
        if (error) throw error;
        return json({ ok: true, updatedAt: data.updated_at });
      }

      if (body.action === 'image') {
        const key = String(body.key ?? '');
        if (!KEY_RE.test(key)) return fail('잘못된 사진 주소입니다');
        const bin = Uint8Array.from(atob(String(body.data ?? '')), (c) => c.charCodeAt(0));
        if (!bin.length || bin.length > MAX_IMAGE) return fail('사진 크기가 맞지 않습니다');
        if (bin[0] !== 0xff || bin[1] !== 0xd8) return fail('JPEG 사진이 아닙니다');
        const { error } = await admin().storage.from(BUCKET).upload(key, bin, { contentType: 'image/jpeg', upsert: true });
        if (error) throw error;
        return json({ ok: true, key });
      }

      if (body.action === 'delete') {
        const eqId = String(body.eqId ?? '');
        if (!eqId || eqId.length > 120) return fail('설비 번호가 잘못되었습니다');
        const { error } = await admin().from('inspections').delete().eq('eq_id', eqId);
        if (error) throw error;
        return json({ ok: true });
      }

      return fail('알 수 없는 요청입니다');
    }

    return fail('허용되지 않은 요청입니다');
  } catch (err) {
    return fail('서버 오류: ' + String((err as Error)?.message ?? err));
  }
});
