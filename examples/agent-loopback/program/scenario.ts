/** Fixed model inputs. Keep program text inside an isolated engine. */
export const roomProgram = `
  const [hours, location] = await Promise.all([
    tools.hours({ room: "reading" }),
    tools.location({})
  ])
  const choice = await tools.ask_question({ question: "Which collection?" })
  if (choice.status !== "answered") throw new Error("Missing reader decision")
  return { opens: hours.opens, desk: location.desk, collection: choice.answer }
`;

export const deniedProgram = `
  const location = await tools.location({})
  try {
    await tools.reserved({})
    return { denied: false }
  } catch {
    return { denied: true, desk: location.desk }
  }
`;
