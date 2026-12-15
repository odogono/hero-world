defmodule MuaServer.MixProject do
  use Mix.Project

  def project do
    [
      app: :mua_server,
      version: "0.1.0",
      elixir: "~> 1.18",
      start_permanent: Mix.env() == :prod,
      elixirc_paths: elixirc_paths(Mix.env()),
      deps: deps()
    ]
  end

  def application do
    [mod: {MuaServer.Application, []}, extra_applications: [:logger, :crypto]]
  end

  defp elixirc_paths(:test), do: ["lib", "test/support"]
  defp elixirc_paths(_), do: ["lib"]

  # NorthTalk's Elixir Host isn't on Hex yet (odogono/odgn-talk#1983), so it
  # is pinned to the commit mua_world uses.
  defp deps do
    [
      {:mua_world, path: "../mua_world"},
      ecs(:odgn_ecs),
      ecs(:odgn_edl),
      ecs(:odgn_ecs_talk),
      ecs(:odgn_ecs_engine),
      {:north_talk,
       github: "odogono/odgn-talk",
       sparse: "impl/elixir",
       ref: "5bae9a9938925d7609476726b4cc8b5acd33277e"},
      {:phoenix, "~> 1.7"},
      {:bandit, "~> 1.5"},
      {:jason, "~> 1.4"},
      {:assent, "~> 0.3"},
      {:req, "~> 0.5"}
    ]
  end

  # The ECS libraries, as odgn-ecs releases them: the store and EDL from Hex,
  # the adapter and engine from the release tag, until NorthTalk is on Hex.
  # While `bun tools/ecs/override.ts enable` has linked an odgn-ecs checkout
  # at .odgn-ecs/elixir, that checkout's instead, overriding the libraries'
  # own declarations of each other (docs/agents/ecs-candidate.md).
  @ecs_version "0.1.0"
  @ecs_git "https://github.com/odogono/odgn-ecs.git"

  defp ecs(app) do
    candidate = Path.expand("../../.odgn-ecs/elixir", __DIR__)

    cond do
      File.dir?(candidate) ->
        {app, path: Path.join(candidate, Atom.to_string(app)), override: true}

      app in [:odgn_ecs, :odgn_edl] ->
        {app, "~> #{@ecs_version}"}

      true ->
        {app, git: @ecs_git, tag: "v#{@ecs_version}", subdir: "impl/elixir/#{app}"}
    end
  end
end
