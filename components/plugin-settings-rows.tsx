"use client";

import { useRef, useState } from "react";
import type { PluginSettingsRow, PluginSettingsSchema } from "@/src/core";
import { CommitInput, SettingsRow, SettingsSlider, ThinSelect, Toggle } from "@/components/settings/controls";
import { SettingsColorControl } from "@/components/settings/color-control";
import { PathPickerControl } from "@/components/settings/path-picker-control";

function SchemaRow({ row, onError }: { row: PluginSettingsRow; onError?: (error: unknown) => void }) {
	const [error, setError] = useState<string>();
	const [pending, setPending] = useState(false);
	const changing = useRef(false);
	const change = async (value: string | number | boolean): Promise<boolean> => {
		if (changing.current || row.disabled) return false;
		try {
			const validate = row.validate as ((value: typeof row.value) => string | undefined) | undefined;
			const message = validate?.(value);
			if (message) { setError(message); return false; }
			if (typeof value === "number" && (!Number.isFinite(value) ||
				("min" in row && row.min !== undefined && value < row.min) ||
				("max" in row && row.max !== undefined && value > row.max))) {
				setError("Value is outside the allowed range."); return false;
			}
			setError(undefined);
			changing.current = true;
			const result = (row.onChange as (value: typeof row.value) => void | Promise<void>)(value);
			if (result && typeof result.then === "function") {
				setPending(true);
				await result;
			}
			return true;
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
			onError?.(err);
			return false;
		} finally { changing.current = false; setPending(false); }
	};
	const rowDisabled = Boolean(row.disabled);
	const inputDisabled = rowDisabled || pending;
	let control;
	switch (row.type) {
		case "toggle":
			control = <Toggle label={row.label} checked={row.value} disabled={rowDisabled} onChange={(value) => { void change(value); }} />;
			break;
		case "dropdown":
			control = (
				<ThinSelect ariaLabel={row.label} value={row.value} disabled={rowDisabled} onChange={(value) => { void change(value); }}>
					{row.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
				</ThinSelect>
			);
			break;
		case "color":
			control = (
				<SettingsColorControl
					ariaLabel={row.label}
					value={row.value}
					presets={row.presets}
					disabled={rowDisabled}
					busy={pending}
					error={error}
					onCommit={(value) => change(value)}
				/>
			);
			break;
		case "slider":
			control = (
				<SettingsSlider
					label={row.label}
					showLabel={false}
					value={row.value}
					display={row.unit ? `${row.value}${row.unit}` : undefined}
					min={row.min}
					max={row.max}
					step={row.step}
					disabled={inputDisabled}
					onChange={(value) => { void change(value); }}
				/>
			);
			break;
		case "number":
			control = row.unit ? (
				<span className="inline-flex items-center gap-1.5">
					<CommitInput
						ariaLabel={row.label}
						type="number"
						value={String(row.value)}
						min={row.min}
						max={row.max}
						step={row.step}
						disabled={inputDisabled}
						className="w-24"
						onCommit={(value) => change(value.trim() ? Number(value) : NaN)}
					/>
					<span aria-hidden="true" className="font-ui text-xs text-[var(--dust)]">{row.unit}</span>
				</span>
			) : (
				<CommitInput
					ariaLabel={row.label}
					type="number"
					value={String(row.value)}
					min={row.min}
					max={row.max}
					step={row.step}
					disabled={inputDisabled}
					onCommit={(value) => change(value.trim() ? Number(value) : NaN)}
				/>
			);
			break;
		case "folder":
		case "file":
			control = (
				<PathPickerControl
					kind={row.type}
					value={row.value}
					placeholder={row.placeholder}
					multiSeparator={row.multiSeparator}
					ariaLabel={row.label}
					testid={`plugin-setting-${row.key}`}
					disabled={inputDisabled}
					onCommit={(value) => change(value)}
				/>
			);
			break;
		case "text":
			control = (
				<CommitInput
					ariaLabel={row.label}
					value={row.value}
					placeholder={row.placeholder}
					disabled={inputDisabled}
					onCommit={(value) => change(value)}
				/>
			);
			break;
	}
	return (
		<div data-plugin-setting={row.key}>
			<SettingsRow label={row.label} hint={row.description} dimmed={rowDisabled}>{control}</SettingsRow>
			{error ? <p role="alert" className="mt-1 text-xs text-[var(--miss)]">{error}</p> : null}
		</div>
	);
}

/** Shared by imperative ctx.ui mounts and the host's declarative settings pages. */
export function PluginSettingsRows({ schema, onError }: { schema: PluginSettingsSchema; onError?: (error: unknown) => void }) {
	return <div className="flex flex-col gap-2">{schema.rows.map((row) => <SchemaRow key={row.key} row={row} onError={onError} />)}</div>;
}
