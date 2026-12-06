import { Input } from "@360workspacenadine/ui/components/input";
import { Label } from "@360workspacenadine/ui/components/label";
import type { AnyFieldApi } from "@tanstack/react-form";
import { type ChangeEvent, useCallback } from "react";

interface TextFieldProps {
	field: AnyFieldApi;
	label: string;
	type?: "text" | "email" | "password" | "tel";
}

export function TextField({ field, label, type = "text" }: TextFieldProps) {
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
						{error?.message}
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
