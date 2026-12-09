import { Input } from "@360workspacenadine/ui/components/input";
import { Label } from "@360workspacenadine/ui/components/label";
import type { AnyFieldApi } from "@tanstack/react-form";
import { type ChangeEvent, useCallback } from "react";

import { useText } from "@/lib/i18n";
import { translateRules, validationText } from "@/lib/messages/validation";

interface TextFieldProps {
	field: AnyFieldApi;
	hint?: string;
	label: string;
	type?: "text" | "email" | "password" | "tel";
}

export function TextField({
	field,
	hint,
	label,
	type = "text",
}: TextFieldProps) {
	const t = useText(validationText);
	const { handleChange: setValue } = field;
	const handleChange = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => {
			setValue(event.target.value);
		},
		[setValue]
	);

	return (
		<div className="space-y-2">
			<Label htmlFor={field.name}>{label}</Label>
			<Input
				aria-describedby={hint ? `${field.name}-hint` : undefined}
				autoComplete={type === "tel" ? "tel" : undefined}
				dir={type === "tel" || type === "email" ? "ltr" : undefined}
				id={field.name}
				inputMode={type === "tel" ? "tel" : undefined}
				name={field.name}
				onBlur={field.handleBlur}
				onChange={handleChange}
				type={type}
				value={field.state.value as string}
			/>
			{hint ? (
				<p className="text-muted-foreground text-xs" id={`${field.name}-hint`}>
					{hint}
				</p>
			) : null}
			{field.state.meta.errors.map(
				(error: { message?: string } | undefined) => (
					<p
						className="text-destructive text-xs"
						data-field-error
						key={error?.message}
					>
						{translateRules(t, error?.message ?? "")}
					</p>
				)
			)}
		</div>
	);
}

interface SubmitState {
	canSubmit: boolean;
	isSubmitting: boolean;
}

export const selectSubmitState = (state: SubmitState): SubmitState => ({
	canSubmit: state.canSubmit,
	isSubmitting: state.isSubmitting,
});
