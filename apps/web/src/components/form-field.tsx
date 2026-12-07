import { Input } from "@360workspacenadine/ui/components/input";
import { Label } from "@360workspacenadine/ui/components/label";
import type { AnyFieldApi } from "@tanstack/react-form";
import { type ChangeEvent, useCallback } from "react";

import { useText } from "@/lib/i18n";
import { authText } from "@/lib/messages/auth";

interface TextFieldProps {
	field: AnyFieldApi;
	label: string;
	type?: "text" | "email" | "password" | "tel";
}

const translate = (text: Record<string, unknown>, message = "") => {
	const known = text[message];
	return typeof known === "string" ? known : message;
};

export function TextField({ field, label, type = "text" }: TextFieldProps) {
	const t = useText(authText);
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
				id={field.name}
				name={field.name}
				onBlur={field.handleBlur}
				onChange={handleChange}
				type={type}
				value={field.state.value as string}
			/>
			{field.state.meta.errors.map(
				(error: { message?: string } | undefined) => (
					<p className="text-red-500" key={error?.message}>
						{translate(t, error?.message)}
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
