'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Notice, Panel, Switch } from '@gk/ui';
import { SECOND_MODEL_FILE, SECOND_MODEL_PAGE, forgetModel, secondReaderOn, setSecondReaderOn, storeModel, storedModelSize } from '@/lib/learn/second-engine';
import { useTx } from '@/lib/tx';

/**
 * D-124 — the second reading (RTMW / DWPose) on this laptop: the operator downloads the model once
 * from its publisher and picks the file here (it stays in this browser), then switches it on.
 * Off by default: it needs a graphics card (WebGPU) and makes the scan slower.
 */
export function SecondReaderCard() {
  const tx = useTx();
  const [on, setOn] = useState(false);
  const [size, setSize] = useState<number | null>(null);
  const [message, setMessage] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setOn(secondReaderOn());
    void storedModelSize().then(setSize).catch(() => setSize(null));
  }, []);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      setSize(await storeModel(file));
      setMessage({ tone: 'info', text: tx('모델을 이 브라우저에 저장했습니다. 다음 스캔부터 씁니다(켜져 있을 때).', 'The model is kept in this browser. Used from the next scan (when on).') });
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      setMessage({ tone: 'danger', text: reason === 'not_onnx' ? tx('.onnx 파일을 골라 주세요.', 'Pick an .onnx file.') : reason === 'size' ? tx('크기가 맞지 않습니다. 전신 모델 파일(약 134MB)을 골라 주세요.', 'Wrong size: pick the whole-body model file (about 134 MB).') : tx('저장하지 못했습니다.', 'Could not keep it.') });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <Panel testId="second-reader">
      <div className="flex flex-col gap-3 p-4">
        <h4 className="font-bold">{tx('스캔 정확도 높이기: 두 번째 판독 (선택)', 'Surer scans: a second reading (optional)')}</h4>
        <p className="text-sm text-muted">
          {tx(
            '다른 종류의 모델로 댄서를 한 번 더 읽어, 두 모델이 같은 자리라고 본 관절은 더 정확하게, 다르게 본 관절은 앞뒤 장면으로 보정합니다. 이 노트북에서만 쓰며 그래픽카드(WebGPU)가 필요하고, 스캔이 느려집니다.',
            'Reads the dancer again with another kind of model: joints both put in the same place get surer, joints they disagree on are filled from the frames around. On this laptop only; needs a graphics card (WebGPU) and makes scans slower.',
          )}
        </p>
        <ol className="flex list-decimal flex-col gap-1 ps-5 text-sm">
          <li>
            {tx('모델 파일 받기: ', 'Download the model: ')}
            <a className="text-primary-text underline" href={SECOND_MODEL_PAGE} target="_blank" rel="noreferrer" data-testid="second-reader-download">
              {SECOND_MODEL_FILE}
            </a>
            {tx(' (Apache-2.0, 약 134MB)', ' (Apache-2.0, about 134 MB)')}
          </li>
          <li>{tx('받은 파일 고르기 (이 브라우저에 저장됨)', 'Pick the file (kept in this browser)')}</li>
          <li>{tx('켜기', 'Switch on')}</li>
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={input} type="file" accept=".onnx" className="sr-only" data-testid="second-reader-file" onChange={(event) => void pick(event.target.files?.[0])} />
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => input.current?.click()} data-testid="second-reader-pick">
            {size ? tx('다른 파일 고르기', 'Pick another file') : tx('모델 파일 고르기', 'Pick the model file')}
          </Button>
          <span className="text-sm" data-testid="second-reader-model" data-size={size ?? 0}>
            {size ? tx(`저장된 모델 ${Math.round(size / 1_000_000)}MB`, `Model kept, ${Math.round(size / 1_000_000)} MB`) : tx('저장된 모델 없음', 'No model kept')}
          </span>
          {size ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void forgetModel().then(() => {
                  setSize(null);
                  setMessage(null);
                })
              }
              data-testid="second-reader-forget"
            >
              {tx('지우기', 'Remove')}
            </Button>
          ) : null}
        </div>
        <Switch
          checked={on}
          onChange={(next) => {
            setSecondReaderOn(next);
            setOn(next);
          }}
          label={tx('두 번째 판독 켜기', 'Use the second reading')}
          description={tx('바꾸면 다음 스캔부터 적용됩니다(처음 켤 때는 화면을 새로 고침).', 'Applies from the next scan (reload the page when switching it on the first time).')}
          testId="second-reader-on"
        />
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      </div>
    </Panel>
  );
}
